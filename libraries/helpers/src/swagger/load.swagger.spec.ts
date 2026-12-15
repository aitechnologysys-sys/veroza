import { SwaggerModule } from '@nestjs/swagger';
import { loadSwagger } from '@gitroom/helpers/swagger/load.swagger';

describe('Swagger docs', () => {
  const saved = process.env.PUBLIC_API_ENABLED;
  afterEach(() => {
    jest.restoreAllMocks();
    if (saved === undefined) delete process.env.PUBLIC_API_ENABLED;
    else process.env.PUBLIC_API_ENABLED = saved;
  });

  it('Swagger is not served while the public API is off', () => {
    delete process.env.PUBLIC_API_ENABLED;
    const setup = jest.spyOn(SwaggerModule, 'setup').mockImplementation(() => undefined);
    const createDocument = jest.spyOn(SwaggerModule, 'createDocument');

    loadSwagger({} as any);

    expect(createDocument).not.toHaveBeenCalled();
    expect(setup).not.toHaveBeenCalled();
  });

  it('Swagger is served at /docs while the public API is on', () => {
    process.env.PUBLIC_API_ENABLED = 'true';
    const document = { openapi: '3.0.0' } as any;
    jest.spyOn(SwaggerModule, 'createDocument').mockReturnValue(document);
    const setup = jest.spyOn(SwaggerModule, 'setup').mockImplementation(() => undefined);
    const app = {} as any;

    loadSwagger(app);

    expect(setup).toHaveBeenCalledWith('docs', app, document);
  });
});
