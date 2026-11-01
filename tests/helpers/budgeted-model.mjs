import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
/** Explicit Mock output contract for the platform safety callback; no network. */
export class BudgetedFakeStreamingChatModel extends FakeStreamingChatModel {
  invocationParams() {
    return { max_tokens: 2048 };
  }
  bindTools() {
    return this;
  }
}
