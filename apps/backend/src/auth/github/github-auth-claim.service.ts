import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { CustomJwtService } from '../custom-jwt/custom-jwt.service';
import { UserReadService } from '../../user/read/user-read.service';
import { UserWriteService } from '../../user/write/user-write.service';
import { GithubClaimProjectBody } from './dto/github-claim-project.body';
import { AccountClaimStatus } from '../../user/core/enum/account-claim-status.enum';
import { AuthMethod } from '../../user/core/enum/auth-method.enum';
import { AuthEventEmitter } from '../events/auth-event.emitter';
import { ProjectLimitService } from '../../project/limit/project-limit-service';
import { TokenResponse } from '../../shared/responses/token.response';
import { UserNormalized } from '../../user/core/entities/user.interface';
import { JwtPayloadDto } from '../custom-jwt/dto/jwt-payload.dto';
import { GithubAuthDataService } from './github-auth-data.service';
import { ClusterReadService } from '../../cluster/read/cluster-read.service';
import { ClusterWriteService } from '../../cluster/write/cluster-write.service';
import { LogdashLogger } from '../../shared/logdash/aggregate-logger';
import { AUTH_LOGGER } from '../../shared/logdash/logdash-tokens';

@Injectable()
export class GithubAuthClaimService {
  constructor(
    private readonly jwtService: CustomJwtService,
    private readonly userReadService: UserReadService,
    private readonly userWriteService: UserWriteService,
    private readonly emitter: AuthEventEmitter,
    @Inject(AUTH_LOGGER) private readonly logger: LogdashLogger,
    private readonly projectLimitService: ProjectLimitService,
    private readonly authGithubDataService: GithubAuthDataService,
    private readonly clusterReadService: ClusterReadService,
    private readonly clusterWriteService: ClusterWriteService,
  ) {}

  public async claimAccount(dto: GithubClaimProjectBody): Promise<TokenResponse> {
    // never log dto.accessToken - it is a live session jwt until the claim succeeds
    this.logger.log(`Claiming account`);

    const githubAccessToken = await this.authGithubDataService.getAccessToken(dto.githubCode);

    const [email, avatar] = await Promise.all([
      this.authGithubDataService.getGithubEmail(githubAccessToken),
      this.authGithubDataService.getGithubAvatar(githubAccessToken),
    ]);

    this.logger.log(`Got user email and avatar`, { email, avatar });

    const tokenPayload = await this.jwtService.getTokenPayload(dto.accessToken);

    if (!tokenPayload) {
      this.logger.warn('Invalid access token');
      throw new UnauthorizedException('Invalid access token');
    }

    const userId = tokenPayload.id;

    this.logger.log(`Access token verified`, { userId });

    const userWithThisEmail = await this.userReadService.readByEmail(email);

    const existingTempUserById = await this.userReadService.readByIdOrThrow(userId);

    const response = userWithThisEmail
      ? await this.claimExistingUser(existingTempUserById, userWithThisEmail)
      : await this.claimNewUser({
          avatar,
          email,
          emailAccepted: dto.emailAccepted,
          existingTempUserById,
          termsAccepted: dto.termsAccepted,
          tokenPayload,
          userId,
        });

    this.emitter.emitAccountClaimedEvent({ userId: userWithThisEmail?.id ?? userId });

    if (existingTempUserById.accountClaimStatus === AccountClaimStatus.Anonymous) {
      await this.jwtService.revokeSession(tokenPayload.sid);
    }

    return response;
  }

  private async claimExistingUser(
    tempUser: UserNormalized,
    existingUser: UserNormalized,
  ): Promise<TokenResponse> {
    const tempUserId = tempUser.id;
    const existingUserId = existingUser.id;

    this.logger.log(`Handling existing user`, { tempUserId, existingUserId });

    if (existingUser.authMethod && existingUser.authMethod !== AuthMethod.Github) {
      this.logger.warn(`Account was created with a different auth method`, {
        userId: existingUserId,
        authMethod: existingUser.authMethod,
      });
      throw new UnauthorizedException('Account was created with a different sign in method');
    }

    // if user is already logged in to his account
    if (tempUserId === existingUserId) {
      this.logger.log(`User was already logged in. Skipping projects ownership propagation logic`);
      return {
        token: await this.jwtService.sign({ id: existingUserId }),
      };
    }

    if (tempUser.accountClaimStatus !== AccountClaimStatus.Anonymous) {
      throw new BadRequestException('User already claimed');
    }

    const isWithinLimit =
      await this.projectLimitService.newProjectWouldBeWithinLimit(existingUserId);

    if (!isWithinLimit) {
      this.logger.warn(`User has reached the service limit`, {
        userId: existingUserId,
      });
      throw new ConflictException('User has reached the service limit');
    }

    if (!existingUser.authMethod) {
      await this.userWriteService.update({ id: existingUserId, authMethod: AuthMethod.Github });
    }

    const affectedClusters = await this.clusterReadService.readByCreatorId(tempUserId);

    for (const cluster of affectedClusters) {
      await this.clusterWriteService.transferOwnership({
        clusterId: cluster.id,
        fromUserId: tempUserId,
        toUserId: existingUserId,
      });
    }

    await this.userWriteService.delete(tempUserId);

    return {
      token: await this.jwtService.sign({ id: existingUserId }),
    };
  }

  private async claimNewUser(dto: {
    email: string;
    userId: string;
    existingTempUserById: UserNormalized;
    emailAccepted?: boolean;
    termsAccepted?: boolean;
    tokenPayload: JwtPayloadDto;
    avatar?: string;
  }): Promise<TokenResponse> {
    this.logger.log('New user just joined', { email: dto.email });

    if (dto.existingTempUserById.accountClaimStatus === AccountClaimStatus.Claimed) {
      throw new BadRequestException('User already claimed');
    }

    const termsAcceptedAt = dto.termsAccepted ? new Date() : undefined;

    this.emitter.emitUserRegisteredEvent({
      userId: dto.userId,
      email: dto.email,
      authMethod: AuthMethod.Github,
      emailAccepted: dto.emailAccepted || false,
    });

    await this.userWriteService.update({
      id: dto.tokenPayload.id,
      accountClaimStatus: AccountClaimStatus.Claimed,
      authMethod: AuthMethod.Github,
      email: dto.email,
      avatarUrl: dto.avatar,
      marketingConsent: dto.emailAccepted || false,
      termsAcceptedAt,
      onboarding: termsAcceptedAt ? { completedAt: termsAcceptedAt } : undefined,
    });

    return {
      token: await this.jwtService.sign({ id: dto.userId }),
    };
  }
}
