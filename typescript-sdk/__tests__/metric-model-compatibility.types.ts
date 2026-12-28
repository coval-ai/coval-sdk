import {
  CovalMetricsAPIMetricModelResourceProviderEnum,
  type CovalMetricsAPIMetricModelResource,
} from '../src/index.js';
import type {
  CovalMetricsAPIMetricModelResourceProviderEnum as GeneratedProvider,
} from '../src/generated/index.js';

const provider: GeneratedProvider = CovalMetricsAPIMetricModelResourceProviderEnum.Openai;
const legacy = {
  model_id: 'openai:legacy',
  display_name: 'Legacy model',
  provider,
  tier: 'standard',
  supports_thinking: false,
} satisfies CovalMetricsAPIMetricModelResource;

export const models: CovalMetricsAPIMetricModelResource[] = [
  legacy,
  { ...legacy, provider: 'coval' },
  { ...legacy, provider: 'coval', supported_surfaces: ['regular_text_judge'] },
];
