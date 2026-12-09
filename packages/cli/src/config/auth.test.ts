/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AuthType } from '@google/gemini-cli-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasOpenAiBaseUrl,
  isOpenAiEndpointConfigured,
  validateAuthMethod,
} from './auth.js';

vi.mock('@google/gemini-cli-core', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@google/gemini-cli-core')>();
  return {
    ...actual,
    loadApiKey: vi.fn().mockResolvedValue(null),
  };
});

vi.mock('./settings.js', () => ({
  loadEnvironment: vi.fn(),
  loadSettings: vi.fn().mockReturnValue({
    merged: vi.fn().mockReturnValue({}),
  }),
}));

/**
 * Keep the suite off the developer's real `~/.gemini`.
 *
 * The gate reads `<home>/.gemini/openai-providers.json`, so on a machine that
 * has providers configured — the normal state for anyone using OpenAI mode —
 * the "nothing set" cases resolved a provider and flipped to `true`. That made
 * the suite pass only on a machine with no providers, which is exactly the
 * environment the bug being fixed never showed up in.
 *
 * Core's `homedir()` honours `GEMINI_CLI_HOME` on every call, so pointing it at
 * an empty temporary directory is enough and needs no mocking.
 */
let isolatedHome: string;

beforeEach(() => {
  isolatedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-suite-home-'));
  vi.stubEnv('GEMINI_CLI_HOME', isolatedHome);
  vi.stubEnv('GEMINI_OPENAI_PROVIDER', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(isolatedHome, { recursive: true, force: true });
});

describe('validateAuthMethod', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', undefined);
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', undefined);
    vi.stubEnv('GOOGLE_CLOUD_PROJECT_ID', undefined);
    vi.stubEnv('GOOGLE_CLOUD_LOCATION', undefined);
    vi.stubEnv('GOOGLE_API_KEY', undefined);
    vi.stubEnv('GEMINI_OPENAI_BASE_URL', undefined);
    vi.stubEnv('GEMINI_OPENAI_MODELID', undefined);
    vi.stubEnv('GEMINI_OPENAI_HEADERS', undefined);
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', undefined);
    vi.stubEnv('GEMINI_MODEL', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    {
      description: 'should return null for LOGIN_WITH_GOOGLE',
      authType: AuthType.LOGIN_WITH_GOOGLE,
      envs: {},
      expected: null,
    },
    {
      description: 'should return null for COMPUTE_ADC',
      authType: AuthType.COMPUTE_ADC,
      envs: {},
      expected: null,
    },
    {
      description: 'should return null for USE_GEMINI if GEMINI_API_KEY is set',
      authType: AuthType.USE_GEMINI,
      envs: { GEMINI_API_KEY: 'test-key' },
      expected: null,
    },
    {
      description:
        'should return an error message for USE_GEMINI if GEMINI_API_KEY is not set',
      authType: AuthType.USE_GEMINI,
      envs: {},
      expected:
        'When using Gemini API, you must specify the GEMINI_API_KEY environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
    {
      description:
        'should return null for USE_VERTEX_AI if GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION are set',
      authType: AuthType.USE_VERTEX_AI,
      envs: {
        GOOGLE_CLOUD_PROJECT: 'test-project',
        GOOGLE_CLOUD_LOCATION: 'test-location',
      },
      expected: null,
    },
    {
      description:
        'should return null for USE_VERTEX_AI if GOOGLE_CLOUD_PROJECT_ID and GOOGLE_CLOUD_LOCATION are set',
      authType: AuthType.USE_VERTEX_AI,
      envs: {
        GOOGLE_CLOUD_PROJECT_ID: 'test-project-id',
        GOOGLE_CLOUD_LOCATION: 'test-location',
      },
      expected: null,
    },
    {
      description:
        'should return a targeted GOOGLE_CLOUD_LOCATION error for USE_VERTEX_AI if GOOGLE_CLOUD_PROJECT is set without GOOGLE_CLOUD_LOCATION',
      authType: AuthType.USE_VERTEX_AI,
      envs: {
        GOOGLE_CLOUD_PROJECT: 'test-project',
      },
      expected:
        'When using Vertex AI with a Google Cloud project, you must also specify the GOOGLE_CLOUD_LOCATION environment variable (or GOOGLE_API_KEY if using express mode).\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
    {
      description:
        'should return a targeted GOOGLE_CLOUD_LOCATION error for USE_VERTEX_AI if GOOGLE_CLOUD_PROJECT_ID is set without GOOGLE_CLOUD_LOCATION',
      authType: AuthType.USE_VERTEX_AI,
      envs: {
        GOOGLE_CLOUD_PROJECT_ID: 'test-project-id',
      },
      expected:
        'When using Vertex AI with a Google Cloud project, you must also specify the GOOGLE_CLOUD_LOCATION environment variable (or GOOGLE_API_KEY if using express mode).\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
    {
      description:
        'should return null for USE_VERTEX_AI if GOOGLE_API_KEY is set',
      authType: AuthType.USE_VERTEX_AI,
      envs: { GOOGLE_API_KEY: 'test-api-key' },
      expected: null,
    },
    {
      description:
        'should return an error message for USE_VERTEX_AI if no required environment variables are set',
      authType: AuthType.USE_VERTEX_AI,
      envs: {},
      expected:
        'When using Vertex AI, you must specify either:\n' +
        '• GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION environment variables.\n' +
        '• GOOGLE_API_KEY environment variable (if using express mode).\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
    {
      description: 'should return an error message for an invalid auth method',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      authType: 'invalid-method' as any,
      envs: {},
      expected: 'Invalid auth method selected.',
    },
    {
      description:
        'should return null for USE_OPENAI when only the OpenAI-named vars are set',
      authType: AuthType.USE_OPENAI,
      envs: {
        GEMINI_OPENAI_BASE_URL: 'https://api.example/v1',
        GEMINI_OPENAI_MODELID: 'some-model',
      },
      expected: null,
    },
    {
      description:
        'should return null for USE_OPENAI when only the fallback vars are set',
      authType: AuthType.USE_OPENAI,
      envs: {
        GOOGLE_GEMINI_BASE_URL: 'https://gateway.example',
        GEMINI_MODEL: 'some-model',
      },
      expected: null,
    },
    {
      description: 'should accept a mix of OpenAI-named and fallback vars',
      authType: AuthType.USE_OPENAI,
      envs: {
        GOOGLE_GEMINI_BASE_URL: 'https://gateway.example',
        GEMINI_OPENAI_MODELID: 'some-model',
      },
      expected: null,
    },
    {
      description: 'should still require a base URL when neither name is set',
      authType: AuthType.USE_OPENAI,
      envs: { GEMINI_OPENAI_MODELID: 'some-model' },
      expected:
        'When using an OpenAI-compatible API, you must specify the GEMINI_OPENAI_BASE_URL environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
    {
      description: 'should still require a model id when neither name is set',
      authType: AuthType.USE_OPENAI,
      envs: { GEMINI_OPENAI_BASE_URL: 'https://api.example/v1' },
      expected:
        'When using an OpenAI-compatible API, you must specify the GEMINI_OPENAI_MODELID environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!',
    },
  ])('$description', async ({ authType, envs, expected }) => {
    for (const [key, value] of Object.entries(envs)) {
      vi.stubEnv(key, value as string);
    }
    expect(await validateAuthMethod(authType)).toBe(expected);
  });
});

describe('isOpenAiEndpointConfigured', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_OPENAI_BASE_URL', undefined);
    vi.stubEnv('GEMINI_OPENAI_MODELID', undefined);
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', undefined);
    vi.stubEnv('GEMINI_MODEL', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The auth flow uses this to decide between prompting for the endpoint and
  // showing the validation error, so it has to agree with validateAuthMethod
  // about which combinations are usable.
  it.each([
    { description: 'nothing set', envs: {}, expected: false },
    {
      description: 'only a base URL',
      envs: { GEMINI_OPENAI_BASE_URL: 'https://api.example/v1' },
      expected: false,
    },
    {
      description: 'only a model id',
      envs: { GEMINI_OPENAI_MODELID: 'some-model' },
      expected: false,
    },
    {
      description: 'both OpenAI names',
      envs: {
        GEMINI_OPENAI_BASE_URL: 'https://api.example/v1',
        GEMINI_OPENAI_MODELID: 'some-model',
      },
      expected: true,
    },
    {
      description: 'the Gemini fallback names',
      envs: {
        GOOGLE_GEMINI_BASE_URL: 'https://api.example/v1',
        GEMINI_MODEL: 'some-model',
      },
      expected: true,
    },
    {
      description: 'an OpenAI name mixed with a fallback name',
      envs: {
        GEMINI_OPENAI_BASE_URL: 'https://api.example/v1',
        GEMINI_MODEL: 'some-model',
      },
      expected: true,
    },
    {
      description: 'empty strings, which count as unset',
      envs: {
        GEMINI_OPENAI_BASE_URL: '',
        GEMINI_OPENAI_MODELID: '',
      },
      expected: false,
    },
  ])('returns $expected when there is $description', ({ envs, expected }) => {
    for (const [key, value] of Object.entries(envs)) {
      vi.stubEnv(key, value as string);
    }
    expect(isOpenAiEndpointConfigured()).toBe(expected);
  });
});

describe('hasOpenAiBaseUrl', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_OPENAI_BASE_URL', undefined);
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The auth dialog uses this to tell a first run (nothing configured — offer a
  // provider) from a half-finished environment (a base URL is already there, so
  // finish the single-endpoint form instead).
  it.each([
    { description: 'nothing set', envs: {}, expected: false },
    {
      description: 'the OpenAI name',
      envs: { GEMINI_OPENAI_BASE_URL: 'https://api.example/v1' },
      expected: true,
    },
    {
      description: 'the Gemini fallback name',
      envs: { GOOGLE_GEMINI_BASE_URL: 'https://api.example/v1' },
      expected: true,
    },
    {
      description: 'an empty string, which counts as unset',
      envs: { GEMINI_OPENAI_BASE_URL: '' },
      expected: false,
    },
  ])('returns $expected when there is $description', ({ envs, expected }) => {
    for (const [key, value] of Object.entries(envs)) {
      vi.stubEnv(key, value as string);
    }
    expect(hasOpenAiBaseUrl()).toBe(expected);
  });
});
