import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class TeamApprovalDto {
  // The version the person looked at, so nobody approves an edit they missed
  @IsInt()
  version: number;
}

export class ClientDecisionDto extends TeamApprovalDto {
  @IsIn(['approve', 'changes'])
  decision: 'approve' | 'changes';

  @IsString()
  @Matches(/\S/, { message: 'Name is required' })
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsString()
  recaptchaToken?: string;
}
