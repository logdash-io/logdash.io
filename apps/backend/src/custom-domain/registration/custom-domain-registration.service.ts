import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CustomDomainReadService } from '../read/custom-domain-read.service';
import { CustomDomainWriteService } from '../write/custom-domain-write.service';
import { CustomDomainDnsService } from '../dns/custom-domain-dns.service';
import { CustomDomainStatus } from '../core/enums/custom-domain-status.enum';
import { AuditLog } from '../../audit-log/creation/audit-log-creation.service';
import { AuditLogCustomDomainAction } from '../../audit-log/core/enums/audit-log-actions.enum';
import { RelatedDomain } from '../../audit-log/core/enums/related-domain.enum';
import { getEnvConfig } from '../../shared/configs/env-configs';
import { LogdashLogger } from '../../shared/logdash/aggregate-logger';
import { CUSTOM_DNS_LOGGER } from '../../shared/logdash/logdash-tokens';
import { errorMessage } from '../../shared/utils/error-message';
import { RedisService } from '../../shared/redis/redis.service';
import { safeHttpRequest } from '../../shared/ssrf/safe-http-request';

const MAX_ATTEMPTS = 60;

@Injectable()
export class CustomDomainRegistrationService {
  constructor(
    private readonly customDomainReadService: CustomDomainReadService,
    private readonly customDomainWriteService: CustomDomainWriteService,
    private readonly customDomainDnsService: CustomDomainDnsService,
    private readonly auditLog: AuditLog,
    @Inject(CUSTOM_DNS_LOGGER) private readonly logger: LogdashLogger,
    private readonly redisService: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_5_SECONDS)
  public async runCron(): Promise<void> {
    if (!(await this.redisService.claimCronTick('custom-domain-verification', 4_000))) {
      return;
    }

    await this.verifyDomains();
  }

  public async verifyDomains(): Promise<void> {
    const domainsToVerify = await this.customDomainReadService.readDomainsToVerify();

    for (const domain of domainsToVerify) {
      try {
        await this.verifyDomain(domain.id, domain.domain, domain.attemptCount);
      } catch (error) {
        this.logger.error('Verifying domain failed', {
          domainId: domain.id,
          domain: domain.domain,
          error: errorMessage(error),
        });
      }
    }
  }

  private async verifyDomain(
    domainId: string,
    domain: string,
    currentAttemptCount: number,
  ): Promise<void> {
    this.logger.info('Verifying domain...', {
      domainId,
      domain,
      currentAttemptCount,
    });

    const newAttemptCount = await this.customDomainWriteService.incrementAttemptCount(
      domainId,
      MAX_ATTEMPTS,
    );

    if (newAttemptCount === null) {
      return;
    }

    if (newAttemptCount >= MAX_ATTEMPTS) {
      await this.auditLog.create({
        action: AuditLogCustomDomainAction.VerificationFailed,
        relatedDomain: RelatedDomain.CustomDomain,
        relatedEntityId: domainId,
      });

      this.logger.info('Domain verification failed...', {
        domainId,
        domain,
        currentAttemptCount,
      });

      await this.customDomainWriteService.update({
        id: domainId,
        status: CustomDomainStatus.Failed,
      });
      return;
    }

    const cnameRecord = await this.customDomainDnsService.checkCnameRecord(domain);

    this.logger.info('Domain verification result', {
      domainId,
      domain,
      cnameRecord,
    });

    if (cnameRecord === getEnvConfig().customDomain.targetCname) {
      await this.customDomainWriteService.update({
        id: domainId,
        status: CustomDomainStatus.Verified,
      });

      void this.pingDomain(domain);

      this.logger.info('Domain verification succeeded...', {
        domainId,
        domain,
        currentAttemptCount,
      });

      await this.auditLog.create({
        action: AuditLogCustomDomainAction.VerificationSucceeded,
        relatedDomain: RelatedDomain.CustomDomain,
        relatedEntityId: domainId,
      });
    }
  }

  private async pingDomain(domain: string): Promise<void> {
    try {
      await safeHttpRequest({ url: `https://${domain}`, validateStatus: null });
    } catch (error) {
      this.logger.warn('Pinging domain failed', {
        domain,
        error: errorMessage(error),
      });
    }
  }
}
