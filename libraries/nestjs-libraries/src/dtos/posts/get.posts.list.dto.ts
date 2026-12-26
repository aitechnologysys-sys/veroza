import {
  IsOptional,
  IsString,
  IsNumber,
  Min,
  Max,
  IsIn,
  IsArray,
} from 'class-validator';
import { Transform } from 'class-transformer';

export const POST_LIST_STATES = [
  'all',
  'scheduled',
  'draft',
  'published',
  // a client has to answer, asked for changes, or answered too late
  'needs-client',
] as const;
export type PostListStateFilter = (typeof POST_LIST_STATES)[number];

export class GetPostsListDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Transform(({ value }) => parseInt(value, 10))
  page?: number = 0;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  @Transform(({ value }) => parseInt(value, 10))
  limit?: number = 20;

  @IsOptional()
  @IsString()
  customer?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }) => (value ? value.split(',') : []))
  integrations?: string[];

  @IsOptional()
  @IsIn(POST_LIST_STATES)
  state?: PostListStateFilter = 'all';
}
