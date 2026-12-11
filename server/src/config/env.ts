import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CLIENT_ORIGIN: z.url().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    // stringbool: env vars are strings, so "false" must become false (not truthy).
    OTP_DEV_ECHO: z.stringbool().default(true),
    KYC_AUTO_APPROVE: z.stringbool().default(false),
    STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
    CLOUDINARY_URL: z
      .string()
      .startsWith('cloudinary://', 'must start with cloudinary://')
      .optional(),
    // Signs LocalStorage's private file links (KYC images). Cloudinary signs its own.
    FILE_URL_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
    // e2e only: raises the login, OTP and admin limits so the browser suite's many logins and admin calls pass (design §10).
    E2E_RELAXED_LIMITS: z.stringbool().default(false),
  })
  .superRefine((e, ctx) => {
    if (e.STORAGE_DRIVER === 'cloudinary' && !e.CLOUDINARY_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_URL'],
        message: 'is required when STORAGE_DRIVER=cloudinary',
      });
    }
    if (e.STORAGE_DRIVER === 'local' && !e.FILE_URL_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['FILE_URL_SECRET'],
        message: 'is required when STORAGE_DRIVER=local',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  // Name every bad key so a misconfigured deploy fails with a readable message.
  const problems = result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  // Fail closed on the raw NODE_ENV, not the parsed one: unset defaults to development, and a
  // production deploy that forgets NODE_ENV must not get the e2e limits.
  if (result.data?.E2E_RELAXED_LIMITS && source.NODE_ENV !== 'development' && source.NODE_ENV !== 'test') {
    problems.push('E2E_RELAXED_LIMITS: only with NODE_ENV set to development or test');
  }
  if (!result.success || problems.length > 0) {
    throw new Error(`Invalid environment variables — ${problems.join('; ')}`);
  }
  return result.data;
}

export const env = parseEnv(process.env);
