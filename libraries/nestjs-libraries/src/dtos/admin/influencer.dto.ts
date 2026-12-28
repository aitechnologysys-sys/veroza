import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class InfluencerSettingsDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;

  // A typo like 100 would give the product away for a year.
  @IsInt()
  @Min(1)
  @Max(90)
  percent: number;

  @IsInt()
  @Min(1)
  @Max(1000)
  firstRewardAt: number;

  @IsInt()
  @Min(1)
  @Max(1000)
  rewardEvery: number;
}

export class CreateInfluencerDto extends InfluencerSettingsDto {
  @Transform(trim)
  @IsEmail()
  email: string;

  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9]{3,20}$/)
  code: string;

  @IsOptional()
  @IsString()
  organizationId?: string;
}

export class UpdateInfluencerDto extends InfluencerSettingsDto {
  @IsBoolean()
  active: boolean;

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
