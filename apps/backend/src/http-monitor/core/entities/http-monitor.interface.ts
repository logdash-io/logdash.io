import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HttpMonitorStatus } from '../../status/enum/http-monitor-status.enum';
import { HttpMonitorMode } from '../enums/http-monitor-mode.enum';

export class HttpMonitorNormalized {
  id: string;
  clusterId: string;
  projectId?: string;
  name: string;
  url?: string;
  notificationChannelsIds: string[];
  mode: HttpMonitorMode;
  badgeKey: string;
  pushKey?: string;
  claimed: boolean;
  createdAt: Date;
}

export class HttpMonitorSerialized {
  @ApiProperty()
  id: string;

  @ApiProperty()
  clusterId: string;

  @ApiPropertyOptional()
  projectId?: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional()
  url?: string;

  @ApiProperty()
  notificationChannelsIds: string[];

  @ApiProperty({ enum: HttpMonitorMode })
  mode: HttpMonitorMode;

  @ApiProperty()
  badgeKey: string;

  @ApiPropertyOptional({
    description:
      'Secret for POST /ping/:pushKey. Absent for a personal API key below monitors:write. For other callers, a push monitor without it is older and pings with its id.',
  })
  pushKey?: string;

  @ApiProperty({ enum: HttpMonitorStatus })
  lastStatus: HttpMonitorStatus;

  @ApiProperty()
  lastStatusCode: number;
}
