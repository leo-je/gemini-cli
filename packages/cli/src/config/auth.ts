/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AuthType,
  loadApiKey,
  describeUnusableOpenAiProvider,
  hasResolvableOpenAiProvider,
  OPENAI_BASE_URL_ENV,
  OPENAI_BASE_URL_FALLBACK_ENV,
  OPENAI_MODEL_ID_ENV,
  OPENAI_MODEL_ID_FALLBACK_ENV,
  parseHeaderJson,
} from '@google/gemini-cli-core';
import { loadEnvironment, loadSettings } from './settings.js';
import { readPersistedProviderId } from '../ui/openai/openAiProviderPreference.js';

/**
 * The provider the last start left in `security.auth.openAiProviderId`.
 *
 * The gate is told about it so a deliberate `/provider` choice is what gets
 * judged, rather than whichever entry happens to sit first in the provider
 * file. `loadSettings` is re-read here for the same reason `loadEnvironment`
 * is: a selection written moments ago must be visible without a restart.
 */
function selectedProviderId(): string | undefined {
  return readPersistedProviderId(loadSettings().merged);
}

/**
 * Whether OpenAI mode has the settings it cannot run without.
 *
 * `validateAuthMethod` below reports each missing variable by name, which is
 * what a user hand-editing `.env` wants. The auth flow calls this instead so it
 * can collect them in the dialog: showing that error to a first-run user leaves
 * them with no way to finish from inside the CLI. Like `validateAuthMethod`,
 * it reloads `.env` first so a value just written is picked up without a
 * restart.
 */
export function isOpenAiEndpointConfigured(): boolean {
  loadEnvironment(loadSettings().merged, process.cwd());

  const hasBaseUrl = hasOpenAiBaseUrl();
  const hasModelId = Boolean(
    process.env[OPENAI_MODEL_ID_ENV] ||
      process.env[OPENAI_MODEL_ID_FALLBACK_ENV],
  );
  if (hasBaseUrl && hasModelId) {
    return true;
  }
  // A provider profile (openai-providers.json, selected by the persisted
  // `security.auth.openAiProviderId`, by GEMINI_OPENAI_PROVIDER, or by being the
  // file's first entry) is an equally valid endpoint configuration. It carries
  // no environment variables, so without this check a provider-only setup would
  // be sent to the endpoint dialog on every start.
  return hasResolvableOpenAiProvider(
    { ...process.env },
    undefined,
    selectedProviderId(),
  );
}

/**
 * Whether `.env` (or the environment) already names an endpoint base URL.
 *
 * Distinguishes a first run — nothing configured, where a provider profile is
 * the durable way to get started — from a partially filled environment, where
 * the user clearly meant to configure the single-endpoint form and only the
 * model is missing. Both cases reach the auth dialog; the caller picks which
 * one to open.
 *
 * Reloads `.env` first, like `isOpenAiEndpointConfigured`, so a value just
 * written is seen without a restart.
 */
export function hasOpenAiBaseUrl(): boolean {
  loadEnvironment(loadSettings().merged, process.cwd());
  return Boolean(
    process.env[OPENAI_BASE_URL_ENV] ||
      process.env[OPENAI_BASE_URL_FALLBACK_ENV],
  );
}

export async function validateAuthMethod(
  authMethod: string,
): Promise<string | null> {
  loadEnvironment(loadSettings().merged, process.cwd());
  if (
    authMethod === AuthType.LOGIN_WITH_GOOGLE ||
    authMethod === AuthType.COMPUTE_ADC
  ) {
    return null;
  }

  if (authMethod === AuthType.USE_GEMINI) {
    const key = process.env['GEMINI_API_KEY'] || (await loadApiKey());
    if (!key) {
      return (
        'When using Gemini API, you must specify the GEMINI_API_KEY environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!'
      );
    }
    return null;
  }

  if (authMethod === AuthType.USE_VERTEX_AI) {
    const hasVertexProject =
      !!process.env['GOOGLE_CLOUD_PROJECT'] ||
      !!process.env['GOOGLE_CLOUD_PROJECT_ID'];
    const hasVertexLocation = !!process.env['GOOGLE_CLOUD_LOCATION'];
    const hasVertexProjectLocationConfig =
      hasVertexProject && hasVertexLocation;
    const hasGoogleApiKey = !!process.env['GOOGLE_API_KEY'];
    if (!hasVertexProjectLocationConfig && !hasGoogleApiKey) {
      if (hasVertexProject && !hasVertexLocation) {
        return (
          'When using Vertex AI with a Google Cloud project, you must also specify the GOOGLE_CLOUD_LOCATION environment variable (or GOOGLE_API_KEY if using express mode).\n' +
          'Update your environment and try again (no reload needed if using .env)!'
        );
      }
      return (
        'When using Vertex AI, you must specify either:\n' +
        '• GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION environment variables.\n' +
        '• GOOGLE_API_KEY environment variable (if using express mode).\n' +
        'Update your environment and try again (no reload needed if using .env)!'
      );
    }
    return null;
  }

  if (authMethod === AuthType.USE_OPENAI) {
    const selected = selectedProviderId();
    // A resolvable provider profile satisfies the endpoint requirements on
    // its own; the environment-variable checks below describe the
    // single-endpoint configuration only.
    if (hasResolvableOpenAiProvider({ ...process.env }, undefined, selected)) {
      try {
        parseHeaderJson(process.env['GEMINI_OPENAI_HEADERS']);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return null;
    }
    // The gate said no, but "no" covers two very different situations. When a
    // provider was selected and exists yet cannot be resolved — its credential
    // variable is unset, its headers are invalid — that reason is the whole
    // story, and reporting it beats sending the user to look at
    // GEMINI_OPENAI_BASE_URL, which was never the problem.
    const providerFailure = describeUnusableOpenAiProvider(
      { ...process.env },
      undefined,
      selected,
    );
    if (providerFailure) {
      return providerFailure;
    }
    // Each setting falls back to the name the Gemini path already uses, so a
    // configuration written before the `GEMINI_OPENAI_*` prefix keeps working.
    // The OpenAI-named variable wins whenever it is set.
    if (
      !process.env['GEMINI_OPENAI_BASE_URL'] &&
      !process.env['GOOGLE_GEMINI_BASE_URL']
    ) {
      return (
        'When using an OpenAI-compatible API, you must specify the GEMINI_OPENAI_BASE_URL environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!'
      );
    }
    if (!process.env['GEMINI_OPENAI_MODELID'] && !process.env['GEMINI_MODEL']) {
      return (
        'When using an OpenAI-compatible API, you must specify the GEMINI_OPENAI_MODELID environment variable.\n' +
        'Update your environment and try again (no reload needed if using .env)!'
      );
    }
    // A malformed GEMINI_OPENAI_HEADERS is reported here so the user sees the
    // reason at startup instead of an unexplained rejection from the endpoint.
    try {
      parseHeaderJson(process.env['GEMINI_OPENAI_HEADERS']);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    // GEMINI_OPENAI_API_KEY is intentionally not required: local servers such as
    // Ollama and LM Studio accept unauthenticated requests.
    return null;
  }

  return 'Invalid auth method selected.';
}
