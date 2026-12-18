import { normalizeAnthropicUsage } from "@machdoch/model-runtime/anthropic-usage";

it("counts every Anthropic input-token category without treating writes as reads", () => {
  expect(
    normalizeAnthropicUsage({
      input_tokens: 30,
      cache_creation_input_tokens: 40,
      cache_read_input_tokens: 50,
      output_tokens: 20,
    }),
  ).toMatchObject({
    inputTokens: 120,
    outputTokens: 20,
    totalTokens: 140,
    cachedInputTokens: 50,
    cacheReadInputTokens: 50,
    cacheWriteInputTokens: 40,
  });
});
