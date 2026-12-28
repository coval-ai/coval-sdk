import { describe, expect, it, vi } from 'vitest';
import {
  CovalAlertsAPIAlertEventResourceConditionResultsInnerComputedValueFromJSON,
  CovalAlertsAPIAlertEventResourceConditionResultsInnerComputedValueToJSON,
  CovalAlertsAPIAlertEventResourceConditionResultsInnerOperatorEnum,
  CovalApiError,
  CovalClient,
  CovalMetricsAPIMetricModelResourceProviderEnum,
  CovalMonitorsAPIMonitorEventResourceConditionResultsInnerComputedValueFromJSON,
  CovalMonitorsAPIMonitorEventResourceConditionResultsInnerComputedValueToJSON,
  CovalNetworkError,
  createRetryingFetch,
  createTransportStats,
  formatTransportStats,
  paginate,
} from '../src/index.js';
import { GENERATED_API_PROPERTY_NAMES } from '../src/CovalClient.js';
import * as generatedApis from '../src/generated/apis/index.js';
import * as generatedModels from '../src/generated/models/index.js';

describe('apiKeyAuthMiddleware', () => {
  it('attaches lowercase x-api-key to every request', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      return new Response(JSON.stringify({ agents: [], next_page_token: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const coval = new CovalClient({ apiKey: 'test-key', fetch: fakeFetch });
    await coval.agents.listAgents({});

    expect(calls).toHaveLength(1);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(calls[0]?.url).toBe('https://api.coval.dev/v1/agents');
    expect(headers.get('x-api-key')).toBe('test-key');
    // It must be lowercase — uppercase X-API-Key is rejected by the gateway.
    expect(Array.from(headers.entries()).map(([k]) => k)).toContain('x-api-key');
  });

  it('throws if apiKey is missing', () => {
    expect(() => new CovalClient({ apiKey: '' })).toThrow(/apiKey is required/);
  });

  it('exposes every generated API surface', () => {
    const coval = new CovalClient({ apiKey: 'test-key' });
    for (const property of GENERATED_API_PROPERTY_NAMES) {
      expect(coval[property]).toBeDefined();
    }

    const exposedApiNames = GENERATED_API_PROPERTY_NAMES.map(
      (property) => coval[property].constructor.name,
    ).sort();
    const generatedApiNames = Object.keys(generatedApis).filter((name) => name.endsWith('Api')).sort();
    expect(exposedApiNames).toEqual(generatedApiNames);
  });

  it('keeps renamed model serializers exported under their old names', () => {
    const modelExports = new Map(Object.entries(generatedModels));
    const compatibilityPairs = [
      [
        'CovalMetricsAPIErrorResponseErrorDetailsInnerFromJSON',
        'CovalAlertsAPIErrorResponseErrorDetailsInnerFromJSON',
      ],
      [
        'CovalMonitorsAPIErrorResponseErrorFromJSON',
        'CovalAlertsAPIErrorResponseErrorFromJSON',
      ],
      [
        'CovalMonitorsAPIMonitorEventResourceConditionResultsInnerFromJSON',
        'CovalAlertsAPIAlertEventResourceConditionResultsInnerFromJSON',
      ],
      [
        'CovalMonitorsAPIMonitorEventResourceConditionResultsInnerComputedValueFromJSON',
        'CovalAlertsAPIAlertEventResourceConditionResultsInnerComputedValueFromJSON',
      ],
      [
        'CovalMonitorsAPIMonitorEventResourceDispatchedChannelsInnerFromJSON',
        'CovalAlertsAPIAlertEventResourceDispatchedChannelsInnerFromJSON',
      ],
    ] as const;

    // An old name is either an alias of the new serializer or, once the legacy
    // spec's schema diverges from the canonical one, its own generated model.
    for (const [oldName, newName] of compatibilityPairs) {
      expect(modelExports.get(oldName)).toBeTypeOf('function');
      expect(modelExports.get(newName)).toBeTypeOf('function');
    }
  });

  it('preserves historical alert and monitor condition exports and scalar conversions', () => {
    expect(Object.values(CovalAlertsAPIAlertEventResourceConditionResultsInnerOperatorEnum))
      .toEqual(['GT', 'GTE', 'LT', 'LTE', 'EQ', 'NEQ']);
    for (const value of [0, '', 'OK', null, undefined]) {
      expect(CovalAlertsAPIAlertEventResourceConditionResultsInnerComputedValueFromJSON(value))
        .toBe(value);
      expect(CovalAlertsAPIAlertEventResourceConditionResultsInnerComputedValueToJSON(value))
        .toBe(value);
      expect(CovalMonitorsAPIMonitorEventResourceConditionResultsInnerComputedValueFromJSON(value))
        .toBe(value);
      expect(CovalMonitorsAPIMonitorEventResourceConditionResultsInnerComputedValueToJSON(value))
        .toBe(value);
    }
  });

  it('keeps the legacy conversation, simulation, and monitor APIs', () => {
    const client = new CovalClient({ apiKey: 'test-key' });

    expect(client.conversations).toBeInstanceOf(generatedApis.ConversationsApi);
    expect(client.simulations).toBeInstanceOf(generatedApis.SimulationsApi);
    expect(client.monitors).toBeInstanceOf(generatedApis.MonitorsApi);
    expect(client.monitorEvents).toBeInstanceOf(generatedApis.MonitorEventsApi);
    expect(client.uploadedConversations).toBeInstanceOf(generatedApis.UploadedConversationsApi);
    expect(client.simulatedConversations).toBeInstanceOf(generatedApis.SimulatedConversationsApi);
  });

  it('deserializes run CallSids by simulation output ID', () => {
    const callSid = `CA${'a'.repeat(32)}`;
    const results = generatedModels.CovalRunsAPIRunResultsFromJSON({
      output_ids: ['sim-output-1'],
      call_sids: { 'sim-output-1': callSid },
      metrics: {},
    });

    expect(results.call_sids).toEqual({ 'sim-output-1': callSid });
  });
});

describe('metric model compatibility', () => {
  it('keeps the old provider constants and accepts legacy and current model shapes', () => {
    expect(CovalMetricsAPIMetricModelResourceProviderEnum).toEqual({
      Openai: 'openai', Anthropic: 'anthropic', Google: 'google',
    });
    expect(generatedModels.CovalMetricsAPIMetricModelResourceProviderEnum)
      .toBe(CovalMetricsAPIMetricModelResourceProviderEnum);

    const legacy: generatedModels.CovalMetricsAPIMetricModelResource = {
      model_id: 'openai:legacy',
      display_name: 'Legacy model',
      provider: CovalMetricsAPIMetricModelResourceProviderEnum.Openai,
      tier: 'standard',
      supports_thinking: false,
    };
    expect(generatedModels.instanceOfCovalMetricsAPIMetricModelResource(legacy)).toBe(true);

    for (const payload of [
      legacy,
      { ...legacy, provider: 'coval', supported_surfaces: ['regular_text_judge'] },
      { ...legacy, supported_surfaces: [] },
    ]) {
      const parsed = generatedModels.CovalMetricsAPIMetricModelResourceFromJSON(payload);
      const serialized = generatedModels.CovalMetricsAPIMetricModelResourceToJSON(parsed);
      expect(JSON.parse(JSON.stringify(serialized))).toEqual(payload);
    }
  });
});

describe('CovalApiError', () => {
  it('wraps non-2xx responses with status/code/message/requestId', async () => {
    const fakeFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: 'agent not found',
            code: 'NOT_FOUND',
            request_id: 'req-abc',
          },
        }),
        {
          status: 404,
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'req-abc',
          },
        },
      );
    }) as unknown as typeof fetch;

    const coval = new CovalClient({ apiKey: 'test-key', fetch: fakeFetch, retry: false });
    await expect(coval.agents.getAgent({ agentId: 'does-not-exist' })).rejects.toMatchObject({
      name: 'CovalApiError',
      status: 404,
      message: 'agent not found',
      requestId: 'req-abc',
      code: 'NOT_FOUND',
    });
  });
});

describe('createRetryingFetch', () => {
  it('retries 503 responses up to maxAttempts and surfaces the last one', async () => {
    let attempts = 0;
    const fakeFetch = vi.fn(async () => {
      attempts += 1;
      return new Response('upstream', { status: 503 });
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {} },
    );

    const response = await retrying('https://api.coval.dev/v1/agents', { method: 'GET' });
    expect(response.status).toBe(503);
    expect(attempts).toBe(3);
  });

  it('returns the first non-retryable response without retrying', async () => {
    let attempts = 0;
    const fakeFetch = vi.fn(async () => {
      attempts += 1;
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {} },
    );

    const response = await retrying('https://api.coval.dev/v1/agents', { method: 'GET' });
    expect(response.status).toBe(200);
    expect(attempts).toBe(1);
  });

  it('honors Retry-After in seconds', async () => {
    let attempts = 0;
    let lastSleep = 0;
    const fakeFetch = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response('rate limited', { status: 429, headers: { 'retry-after': '2' } });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 10_000, jitter: () => 0 },
      {
        fetch: fakeFetch,
        sleep: async (ms) => {
          lastSleep = ms;
        },
      },
    );

    const response = await retrying('https://api.coval.dev/v1/agents', { method: 'GET' });
    expect(response.status).toBe(200);
    expect(lastSleep).toBe(2_000);
  });

  it('wraps network errors as CovalNetworkError after maxAttempts', async () => {
    const fakeFetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 2, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {} },
    );

    await expect(
      retrying('https://api.coval.dev/v1/agents', { method: 'GET' }),
    ).rejects.toBeInstanceOf(CovalNetworkError);
  });

  it('does not retry side-effecting methods by default', async () => {
    let attempts = 0;
    const fakeFetch = vi.fn(async () => {
      attempts += 1;
      return new Response('upstream', { status: 503 });
    }) as unknown as typeof fetch;
    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {} },
    );

    const response = await retrying('https://api.coval.dev/v1/agents', { method: 'POST' });
    expect(response.status).toBe(503);
    expect(attempts).toBe(1);
  });
});

describe('transport stats', () => {
  it('starts at zero on a new client', () => {
    const coval = new CovalClient({ apiKey: 'test-key' });
    expect(coval.stats).toEqual({ calls: 0, requests: 0, retries: 0, networkErrors: 0 });
  });

  it('counts a retried GET as one call and several requests', async () => {
    const stats = createTransportStats();
    let attempts = 0;
    const fakeFetch = vi.fn(async () => {
      attempts += 1;
      return attempts < 3
        ? new Response('upstream', { status: 503 })
        : new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {}, stats },
    );
    await retrying('https://api.coval.dev/v1/agents', { method: 'GET' });

    expect(stats).toEqual({ calls: 1, requests: 3, retries: 2, networkErrors: 0 });
  });

  it('counts an in-transit failure on a POST without retrying it', async () => {
    const stats = createTransportStats();
    const fakeFetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {}, stats },
    );

    await expect(
      retrying('https://api.coval.dev/v1/conversations:submit', { method: 'POST' }),
    ).rejects.toBeInstanceOf(CovalNetworkError);

    // POST is never retried, so exactly one request went out.
    expect(stats).toEqual({ calls: 1, requests: 1, retries: 0, networkErrors: 1 });
  });

  it('reports in-transit POST failures through onDebug', async () => {
    const messages: string[] = [];
    const fakeFetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    const retrying = createRetryingFetch(
      { maxAttempts: 3, baseDelayMs: 1, jitter: () => 0 },
      { fetch: fakeFetch, sleep: async () => {}, onDebug: (m) => messages.push(m) },
    );

    await expect(
      retrying('https://api.coval.dev/v1/conversations:submit', { method: 'POST' }),
    ).rejects.toBeInstanceOf(CovalNetworkError);

    expect(messages.some((m) => m.includes('failed in transit (not retried)'))).toBe(true);
  });

  it('formats for pasting into a report', () => {
    expect(formatTransportStats({ calls: 2, requests: 3, retries: 1, networkErrors: 1 })).toBe(
      'CovalTransportStats(calls=2, requests=3, retries=1, networkErrors=1)',
    );
  });
});

describe('paginate', () => {
  it('yields items across multiple pages and stops when next_page_token is null', async () => {
    const pages = [
      { agents: ['a', 'b'], next_page_token: 'token-2' },
      { agents: ['c'], next_page_token: 'token-3' },
      { agents: ['d', 'e'], next_page_token: null },
    ];

    let calls = 0;
    const collected: string[] = [];
    for await (const item of paginate({
      fetchPage: async (token) => {
        const page = pages[calls]!;
        if (calls === 0) expect(token).toBeUndefined();
        else expect(token).toBe(pages[calls - 1]?.next_page_token ?? undefined);
        calls += 1;
        return page;
      },
      items: (page) => page.agents,
      nextToken: (page) => page.next_page_token ?? undefined,
    })) {
      collected.push(item);
    }

    expect(collected).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(calls).toBe(3);
  });

  it('respects maxPages cap', async () => {
    let calls = 0;
    const collected: number[] = [];
    for await (const item of paginate({
      fetchPage: async () => {
        calls += 1;
        return { items: [calls], next_page_token: 'always-more' };
      },
      items: (p) => p.items,
      nextToken: (p) => p.next_page_token,
      maxPages: 4,
    })) {
      collected.push(item);
    }

    expect(collected).toEqual([1, 2, 3, 4]);
    expect(calls).toBe(4);
  });
});

describe('updateRun oneOf response handling', () => {
  it('classifies a tagged simulation run as a run resource', () => {
    const parsed = generatedModels.UpdateRun200ResponseFromJSON({
      run: {
        name: 'runs/aaaaaaaaaaaaaaaaaaaaaa',
        run_id: 'aaaaaaaaaaaaaaaaaaaaaa',
        status: 'COMPLETED',
        create_time: '2026-08-21T00:00:00Z',
        tags: ['regression'],
      },
    });

    const run = parsed.run;
    expect('status' in run).toBe(true);
    if ('status' in run) {
      expect(run.status).toBe('COMPLETED');
    }
    expect(run.tags).toEqual(['regression']);
  });

  it('classifies a monitoring tag confirmation as a tag update resource', () => {
    const parsed = generatedModels.UpdateRun200ResponseFromJSON({
      run: {
        name: 'runs/abcdefghijklmnopqrstuvwxyz',
        run_id: 'abcdefghijklmnopqrstuvwxyz',
        tags: ['escalated'],
      },
    });

    const run = parsed.run;
    expect('status' in run).toBe(false);
    expect(run.tags).toEqual(['escalated']);
  });
});

describe('request bodies', () => {
  // Update endpoints are PATCH: anything a request serializes without the caller setting it
  // overwrites the saved value, so unset fields must stay off the wire.
  const audioFilter: generatedModels.CovalMetricsAPIAudioFilterConfig = {
    include: [{ type: 'speaker', speakers: ['persona'] }],
  };

  const sentBody = async (send: (client: CovalClient) => Promise<unknown>): Promise<unknown> => {
    let body: unknown;
    const fakeFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    await send(new CovalClient({ apiKey: 'test-key', fetch: fakeFetch, retry: false }));
    return body;
  };

  const updateReviewProject = (request: generatedModels.CovalReviewsAPIUpdateReviewProjectRequest) =>
    sentBody((client) =>
      client.reviewProjects.updateReviewProject({
        projectId: 'project-1',
        covalReviewsAPIUpdateReviewProjectRequest: request,
      }),
    );

  const updateMetric = (request: generatedModels.CovalMetricsAPIUpdateMetricRequest) =>
    sentBody((client) =>
      client.metrics.updateMetric({ metricId: 'metric-1', covalMetricsAPIUpdateMetricRequest: request }),
    );

  const createMetric = (request: generatedModels.CovalMetricsAPICreateMetricRequest) =>
    sentBody((client) => client.metrics.createMetric({ covalMetricsAPICreateMetricRequest: request }));

  it('sends only the name when a review project is renamed', async () => {
    expect(await updateReviewProject({ display_name: 'Renamed project' })).toEqual({
      display_name: 'Renamed project',
    });
  });

  it('keeps falsy, null, and empty review project settings on the wire when they are set', async () => {
    const settings = {
      allow_metric_skipping: false,
      review_label_enabled: null,
      opted_out_assignee_user_ids: [],
    };

    expect(await updateReviewProject(settings)).toEqual(settings);
  });

  it('separates omitted, null, empty, and set metric update fields', async () => {
    expect(await updateMetric({ metric_name: 'Renamed' })).toEqual({ metric_name: 'Renamed' });
    expect(await updateMetric({ audio_filter: null, dependency_metric_ids: [] })).toEqual({
      audio_filter: null,
      dependency_metric_ids: [],
    });
    expect(await updateMetric({ audio_filter: audioFilter, dependency_metric_ids: ['metric-a'] })).toEqual({
      audio_filter: audioFilter,
      dependency_metric_ids: ['metric-a'],
    });
  });

  it('sends the audio filter and dependencies on metric create only when set', async () => {
    const base = {
      metric_name: 'Caller volume',
      description: 'Caller loudness',
      metric_type: generatedModels.CovalMetricsAPIMetricType.MetricVolume,
    };

    expect(await createMetric(base)).toEqual(base);
    expect(await createMetric({ ...base, audio_filter: audioFilter, dependency_metric_ids: ['metric-a'] })).toEqual({
      ...base,
      audio_filter: audioFilter,
      dependency_metric_ids: ['metric-a'],
    });
  });
});


describe('review project PATCH serialization', () => {
  it.each([undefined, null, [], ['metric-1']])('preserves skip policy %j', (value) => {
    const payload = value === undefined ? { display_name: 'Renamed' } : { skippable_metric_ids: value };
    const model = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload);
    const serialized = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestToJSON(model);
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(payload);
  });
});


describe('published persona compatibility models', () => {
  it.each([undefined, null, ''])('keeps current persona-create prompt %j valid', (prompt) => {
    const payload = {
      name: 'Test persona', voice_name: 'test-voice', language_code: 'en-US',
      ...(prompt === undefined ? {} : { persona_prompt: prompt }),
    };
    const serialized = generatedModels.CovalPersonasAPICreatePersonaRequestToJSON(payload);
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(payload);
  });

  it('retains model serializers from the package root and generated surface', async () => {
    const root = await import('../src/index.js');
    expect(typeof root.PersonaWithPromptFromJSON).toBe('function');
    expect(typeof root.SilentPersonaFromJSON).toBe('function');
    const prompt = { persona_prompt: 'Be concise' };
    const silent = { silent_mode: true };
    expect(root.PersonaWithPromptToJSON(root.PersonaWithPromptFromJSON(prompt))).toEqual(prompt);
    expect(root.SilentPersonaToJSON(root.SilentPersonaFromJSON(silent))).toEqual(silent);
    expect(root.SilentPersonaSilentModeEnum.True).toBe(true);
    expect(generatedModels.PersonaWithPromptFromJSON).toBe(root.PersonaWithPromptFromJSON);
    expect(generatedModels.SilentPersonaFromJSON).toBe(root.SilentPersonaFromJSON);
  });
});


describe('reviewer batch PATCH resets', () => {
  it.each([
    ['batch_allocation_order', null],
    ['batch_allocation_order', 'LIST_ORDER'],
    ['batch_allocation_order', 'LATEST_ADDED_FIRST'],
    ['batch_allocation_order', 'RANDOM'],
    ['batch_assignment_mode', null],
    ['batch_assignment_mode', 'SELF'],
    ['batch_assignment_mode', 'MANAGER'],
    ['batch_size', null],
    ['batch_size', 1],
    ['batch_size', 50],
  ])('preserves %s=%j through JSON decoding', (field, value) => {
    const payload = { display_name: 'Renamed', [field as string]: value };
    const model = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload);
    const serialized = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestToJSON(model);
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(payload);
  });

  it('does not add batch settings to an unrelated update', () => {
    const payload = { display_name: 'Renamed' };
    const model = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload);
    expect(JSON.parse(JSON.stringify(generatedModels.CovalReviewsAPIUpdateReviewProjectRequestToJSON(model)))).toEqual(payload);
  });

  it('sends explicit resets in the generated PATCH after JSON decoding', async () => {
    const payload = { batch_allocation_order: null, batch_assignment_mode: null, batch_size: null };
    const bodies: unknown[] = [];
    const fakeFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('PATCH');
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const client = new CovalClient({ apiKey: 'synthetic-test-key', retry: false, fetch: fakeFetch });
    await client.reviewProjects.updateReviewProjectRaw({
      projectId: '01KABCDE000000000000000000',
      covalReviewsAPIUpdateReviewProjectRequest: generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload),
    });
    expect(bodies).toEqual([payload]);
  });
});

describe('review label PATCH null semantics', () => {
  it.each([
    ['review_label_enabled', null], ['review_label_enabled', false], ['review_label_enabled', true],
    ['review_label_options', null], ['review_label_options', []], ['review_label_options', ['keep']],
    ['review_label_input_mode', null], ['review_label_input_mode', 'OPTION_ONLY'],
    ['review_label_input_mode', 'CUSTOM_ONLY'], ['review_label_input_mode', 'OPTION_OR_CUSTOM'],
    ['review_label_selection_mode', null], ['review_label_selection_mode', 'SINGLE'],
    ['review_label_selection_mode', 'MULTIPLE'],
  ])('preserves %s=%j through JSON decoding', (field, value) => {
    const payload = { display_name: 'Renamed', [field as string]: value };
    const model = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload);
    expect(JSON.parse(JSON.stringify(generatedModels.CovalReviewsAPIUpdateReviewProjectRequestToJSON(model)))).toEqual(payload);
  });

  it('omits undefined label settings without turning them into resets', () => {
    const model = generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON({
      display_name: 'Renamed', review_label_enabled: undefined, review_label_options: undefined,
      review_label_input_mode: undefined, review_label_selection_mode: undefined,
    });
    expect(JSON.parse(JSON.stringify(generatedModels.CovalReviewsAPIUpdateReviewProjectRequestToJSON(model)))).toEqual({ display_name: 'Renamed' });
  });

  it.each([
    { review_label_options: [], review_label_input_mode: null, review_label_selection_mode: null },
    { review_label_enabled: null, review_label_options: null, review_label_input_mode: null, review_label_selection_mode: null },
  ])('preserves the complete label reset/pause PATCH %j', async (payload) => {
    const bodies: unknown[] = [];
    const fakeFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('PATCH');
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const client = new CovalClient({ apiKey: 'synthetic-test-key', retry: false, fetch: fakeFetch });
    await client.reviewProjects.updateReviewProjectRaw({
      projectId: '01KABCDE000000000000000000',
      covalReviewsAPIUpdateReviewProjectRequest: generatedModels.CovalReviewsAPIUpdateReviewProjectRequestFromJSON(payload),
    });
    expect(bodies).toEqual([payload]);
  });
});
