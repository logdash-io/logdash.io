import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import {
  AccessRestriction,
  AccessRestrictionValidator,
} from '../../../personal-api-key/core/types/access-restriction.type';

export class ApproveMcpConsentBody {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  consentId: string;

  @ApiPropertyOptional({
    type: AccessRestrictionValidator,
    description: 'The domains or services the token reaches. Defaults to every domain of the user.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AccessRestrictionValidator)
  access?: AccessRestriction;
}
