import { PublicDashboardMonitorsService } from '../../public-dashboard/monitors/public-dashboard-monitors.service';
import { Body, Controller, ForbiddenException, Get, Post, Put } from '@nestjs/common';
import { CurrentSessionId } from '../../auth/core/decorators/current-session-id.decorator';
import { CurrentUserId } from '../../auth/core/decorators/current-user-id.decorator';
import { UserReadService } from '../read/user-read.service';
import { UserNormalized, UserSerialized } from './entities/user.interface';
import { ApiBearerAuth, ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserSerializer } from './entities/user.serializer';
import { UpdatePublicUserBody } from './dto/update-public-user.body';
import { UserWriteService } from '../write/user-write.service';
import { AccountClaimStatus } from './enum/account-claim-status.enum';
import { CustomJwtService } from '../../auth/custom-jwt/custom-jwt.service';
import { Public } from '../../auth/core/decorators/is-public';
import { RequireScope } from '../../auth/core/decorators/require-scope.decorator';
import { Resource } from '../../personal-api-key/core/enums/resource.enum';
import { Action } from '../../personal-api-key/core/enums/action.enum';
import { CreateAnonymousUserResponse } from './dto/create-anonymous-user.response';
import { CreateAnonymousUserBody } from './dto/create-anonymous-user.body';
import { ThrottleAccountCreation } from '../../shared/throttling/rate-limit.decorator';
import { ClusterWriteService } from '../../cluster/write/cluster-write.service';
import { ClusterTier } from '../../cluster/core/enums/cluster-tier.enum';
import { ClusterSerializer } from '../../cluster/core/entities/cluster.serializer';
import { ClusterRole } from '../../cluster/core/enums/cluster-role.enum';
import { getEnvConfig } from '../../shared/configs/env-configs';
import { UpdateConsentsBody } from './dto/update-consents.body';
import { CompleteOnboardingBody } from './dto/complete-onboarding.body';
import { UserEventEmitter } from '../events/user-event.emitter';
import { TokenResponse } from '../../shared/responses/token.response';

@Controller('users')
@ApiTags('Users')
@ApiBearerAuth()
export class UserCoreController {
  constructor(
    private readonly userReadService: UserReadService,
    private readonly userWriteService: UserWriteService,
    private readonly jwtService: CustomJwtService,
    private readonly clusterWriteService: ClusterWriteService,
    private readonly userEventEmitter: UserEventEmitter,
    private readonly publicDashboardMonitorsService: PublicDashboardMonitorsService,
  ) {}

  @Get('me')
  @RequireScope(Resource.Account, Action.Read)
  @ApiResponse({ type: UserSerialized })
  public async readCurrentUser(@CurrentUserId() userId: string): Promise<UserSerialized> {
    const user = await this.userReadService.readByIdOrThrow(userId);

    return UserSerializer.serialize(user);
  }

  @Post('me/token')
  @ApiResponse({ type: TokenResponse })
  public async renewSessionToken(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
  ): Promise<TokenResponse> {
    await this.readClaimedUserOrThrow(userId);

    return {
      token: await this.jwtService.sign({ id: userId, sid: sessionId }),
    };
  }

  @Put('me')
  @ApiResponse({ type: UserSerialized })
  public async updateCurrentUser(
    @Body() dto: UpdatePublicUserBody,
    @CurrentUserId() userId: string,
  ): Promise<UserSerialized> {
    const user = await this.userReadService.readByIdOrThrow(userId);

    return UserSerializer.serialize(user);
  }

  @Put('me/consents')
  @ApiResponse({ type: UserSerialized })
  public async updateConsents(
    @Body() dto: UpdateConsentsBody,
    @CurrentUserId() userId: string,
  ): Promise<UserSerialized> {
    const user = await this.readClaimedUserOrThrow(userId);

    const updatedUser = await this.userWriteService.update({
      id: userId,
      termsAcceptedAt: user.termsAcceptedAt ?? new Date(),
      marketingConsent: dto.marketingConsent,
    });

    if (dto.marketingConsent && !user.marketingConsent) {
      this.userEventEmitter.emitMarketingConsentGiven({ userId, email: user.email });
    }

    return UserSerializer.serialize(updatedUser);
  }

  @Put('me/onboarding')
  @ApiResponse({ type: UserSerialized })
  public async completeOnboarding(
    @Body() dto: CompleteOnboardingBody,
    @CurrentUserId() userId: string,
  ): Promise<UserSerialized> {
    await this.readClaimedUserOrThrow(userId);

    const updatedUser = await this.userWriteService.update({
      id: userId,
      onboarding: {
        ...(dto.role && { role: dto.role }),
        ...(dto.source && { source: dto.source }),
        completedAt: new Date(),
      },
    });

    return UserSerializer.serialize(updatedUser);
  }

  @Public()
  @ThrottleAccountCreation()
  @Post('anonymous')
  @ApiBody({ type: CreateAnonymousUserBody, required: false })
  @ApiResponse({ type: CreateAnonymousUserResponse })
  public async createAnonymousUser(
    @Body() dto: CreateAnonymousUserBody,
  ): Promise<CreateAnonymousUserResponse> {
    const user = await this.userWriteService.create({
      accountClaimStatus: AccountClaimStatus.Anonymous,
    });

    const { removeAfterHours } = getEnvConfig().anonymousAccounts;

    const token = await this.jwtService.sign(
      { id: user.id },
      { expiresIn: `${removeAfterHours}h` },
    );

    const cluster = await this.clusterWriteService.create({
      name: dto.clusterName ?? 'My domain',
      creatorId: user.id,
      tier: ClusterTier.Free,
      roles: {
        [user.id]: ClusterRole.Creator,
      },
    });

    await this.publicDashboardMonitorsService.createDefaultDashboard(cluster.id);

    return {
      user: UserSerializer.serialize(user),
      cluster: ClusterSerializer.serialize(cluster),
      token,
    };
  }

  private async readClaimedUserOrThrow(userId: string): Promise<UserNormalized> {
    const user = await this.userReadService.readByIdOrThrow(userId);

    if (user.accountClaimStatus !== AccountClaimStatus.Claimed) {
      throw new ForbiddenException('Anonymous users cannot do this');
    }

    return user;
  }
}
