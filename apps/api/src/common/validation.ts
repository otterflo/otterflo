import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { invalid } from './errors.js';

/** "name must be shorter than or equal to 64 characters; color must be one of …". */
export function validationMessages(errors: ValidationError[], parent = ''): string[] {
  return errors.flatMap((error) => {
    const path = parent ? `${parent}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map((message) =>
      parent ? message.replace(error.property, path) : message,
    );
    return [...own, ...validationMessages(error.children ?? [], path)];
  });
}

/** Validates DTOs (class-validator) and answers 400 `invalid` with every problem. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => invalid(validationMessages(errors).join('; ') || 'The request is not valid.'),
  });
}
