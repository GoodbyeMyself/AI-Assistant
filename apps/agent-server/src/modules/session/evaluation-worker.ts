/** 在进程内串行派发实验，执行记录由 PostgreSQL 保存。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { EvaluationExperiments } from "./evaluation-experiments.js";
import type { AgentService } from "./service.js";
import { ServiceError } from "../../shared/errors.js";

export class EvaluationWorker {
    private readonly jobs = new Map<string, Promise<void>>();
    private readonly shutdown = new AbortController();

    constructor(
        private readonly experiments: EvaluationExperiments,
        private readonly service: AgentService,
        private readonly checkAuthorization: (principal: VerifiedPrincipal) => Promise<void>,
    ) {}

    start(
        experiment: Awaited<ReturnType<EvaluationExperiments["create"]>>,
        principal: VerifiedPrincipal,
    ) {
        if (
            experiment.status !== "queued" ||
            this.jobs.has(experiment.id) ||
            this.shutdown.signal.aborted
        )
            return;
        const job = this.run(experiment, principal)
            .catch(async () => {
                console.error("Offline evaluation dispatch stopped.");
                await this.experiments.stop(experiment.id, principal).catch(() => undefined);
            })
            .finally(() => this.jobs.delete(experiment.id));
        this.jobs.set(experiment.id, job);
    }

    async close() {
        this.shutdown.abort();
        await Promise.allSettled(this.jobs.values());
    }

    private async run(
        experiment: Awaited<ReturnType<EvaluationExperiments["create"]>>,
        principal: VerifiedPrincipal,
    ) {
        const { id, modelVersion, deadlineAt } = experiment;
        const signal = AbortSignal.any([
            this.shutdown.signal,
            AbortSignal.timeout(Math.max(0, deadlineAt.getTime() - Date.now())),
        ]);
        while (!signal.aborted) {
            await this.experiments.reconcile(id, principal);
            try {
                await this.checkAuthorization(principal);
            } catch (error) {
                if (!(error instanceof ServiceError) || error.status !== 401) throw error;
                await this.experiments.requireAuthorization(id, principal);
                return;
            }
            const entry = await this.experiments.claimNext(id, principal);
            if (!entry) break;
            try {
                if (!entry.input) throw new Error("Evaluation case expired.");
                signal.throwIfAborted();
                const modelId = modelVersion.slice(0, modelVersion.lastIndexOf("@"));
                const session = await this.service.createSession(
                    { mode: "standalone", title: "离线评测", modelId },
                    principal,
                );
                const snapshot = await this.service.createSnapshot({}, "standalone", principal);
                signal.throwIfAborted();
                const run = await this.service.createRun(
                    session.id,
                    {
                        message: entry.input,
                        contextSnapshotId: snapshot.id,
                        clientRequestId: entry.requestId,
                    },
                    principal,
                    {
                        readOnlyEvaluation: true,
                        evaluationExperimentId: id,
                        modelConfigVersion: modelVersion,
                    },
                );
                const cancel = () => {
                    void this.service.runner.cancel(run.id, principal).catch(() => undefined);
                };
                signal.addEventListener("abort", cancel, { once: true });
                if (signal.aborted) cancel();
                try {
                    await this.service.runner.wait(run.id);
                } finally {
                    signal.removeEventListener("abort", cancel);
                }
            } catch {
                await this.experiments.reconcile(id, principal);
                await this.experiments.failDispatch(id, entry.position, principal);
            }
        }
        await this.experiments.reconcile(id, principal);
        if (signal.aborted) await this.experiments.stop(id, principal);
    }
}
