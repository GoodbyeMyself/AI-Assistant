/** 验证budgeted模型的行为与边界。 */

import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
/** Explicit Mock output contract for the platform safety callback; no network. */
export class BudgetedFakeStreamingChatModel extends FakeStreamingChatModel {
    /** 提供invocationParams。 */
    invocationParams() {
        return { max_tokens: 2048 };
    }

    /** 提供bind工具。 */
    bindTools() {
        return this;
    }
}
