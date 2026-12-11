import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString } from 'class-validator';

/**
 * An emailed YouTube data deletion request, as an operator enters it. At least
 * one of email, organizationId or integrationId is required; the controller
 * checks that, since it spans fields.
 */
export class YouTubeDataDeletionRequestDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  organizationId?: string;

  @IsOptional()
  @IsString()
  integrationId?: string;

  /** Without `true` the request is a dry run. */
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}
