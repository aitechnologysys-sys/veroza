import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

// Something to see: spaces and zero-width characters alone look blank
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
// What the database column can hold
const MAX_INT = 2_147_483_647;

export class TeamApprovalDto {
  // The version the person looked at, so nobody approves an edit they missed
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  version: number;
}

export class ClientDecisionDto extends TeamApprovalDto {
  @IsIn(['approve', 'changes'])
  decision: 'approve' | 'changes';

  @IsString()
  @Matches(VISIBLE, { message: 'Name is required' })
  @MaxLength(80)
  name: string;

  // Without it the team would not know what to change
  @ValidateIf(({ decision, note }) => decision === 'changes' || note != null)
  @IsString()
  @Matches(VISIBLE, { message: 'Write what should change' })
  @MaxLength(2000)
  note?: string;

  // The secret part of the client's link
  @IsOptional()
  @IsString()
  @MaxLength(100)
  token?: string;

  @IsOptional()
  @IsString()
  recaptchaToken?: string;
}
