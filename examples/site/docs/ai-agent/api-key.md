---
audience: meta
title: Get and unlock your API key
---

# Get and unlock your API key

The docs agent calls our internal LLM proxy directly from your browser. You need a personal API key.

## Get a key

1. Sign in to the LLM proxy portal (replace with your real URL).
2. Create a personal API key and copy it.
3. Click the robot icon in the top bar, choose the key icon, and paste the key.

The key is stored **only in this browser** (local storage). It stays until you clear site data or choose **Forget key**.

## "Your API key is locked"

The proxy locks keys daily. When the agent shows **Your API key is locked**:

1. Open the proxy's unlock page and unlock your key.
2. Click **Retry** in the agent. The same key keeps working; you do not need to re-enter it.

## Search without a key

The top search bar and the [search page](/search) always work, even without a key.

## Try it with a free LLM (example site only)

The example site uses a local **mock LLM** by default. The mock doesn't reason: it quotes the top keyword hit for your exact words, labelled **[Mock LLM]**. To see real answers:

1. Create a free key at [OpenRouter](https://openrouter.ai/keys).
2. In `examples/site`, copy `.env.example` to `.env.local`. It sets the endpoint and a free model that supports tool calling, and it holds no secrets.
3. Run `npm run start:live` from the repo root, then paste your key into the dialog.

Free tiers can log prompts, so use only public docs like these. They also have tight rate limits.
