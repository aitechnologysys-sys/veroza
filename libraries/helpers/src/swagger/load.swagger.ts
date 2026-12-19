import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { INestApplication } from '@nestjs/common';
import { isPublicApiEnabled } from '@gitroom/helpers/utils/feature.flags';

export const loadSwagger = (app: INestApplication) => {
  if (!isPublicApiEnabled()) {
    return;
  }

  const config = new DocumentBuilder()
    .setTitle('Postaryx Swagger')
    .setDescription('API description')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);
};
