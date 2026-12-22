import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CustomJwtService } from '../custom-jwt/custom-jwt.service';
import { CurrentSessionId } from './decorators/current-session-id.decorator';

@Controller('auth')
@ApiTags('Auth')
@ApiBearerAuth()
export class AuthCoreController {
  constructor(private readonly jwtService: CustomJwtService) {}

  @Post('logout')
  @HttpCode(204)
  @ApiResponse({ status: 204 })
  public async logout(@CurrentSessionId() sessionId: string): Promise<void> {
    await this.jwtService.revokeSession(sessionId);
  }
}
