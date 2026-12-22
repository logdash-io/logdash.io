import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../../auth/core/types/authenticated-request.type';

@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected getTracker(request: AuthenticatedRequest): Promise<string> {
    return request.user ? Promise.resolve(`user:${request.user.id}`) : super.getTracker(request);
  }
}
