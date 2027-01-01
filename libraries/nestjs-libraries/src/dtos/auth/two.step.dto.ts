import { IsDefined, IsString, MaxLength } from 'class-validator';

export class TwoStepPasswordDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  password: string;
}

export class TwoStepCodeDto {
  @IsString()
  @IsDefined()
  @MaxLength(30)
  code: string;
}

export class TwoStepLoginDto extends TwoStepCodeDto {
  @IsString()
  @IsDefined()
  @MaxLength(2000)
  challenge: string;
}
