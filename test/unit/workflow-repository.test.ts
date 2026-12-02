import { it } from "node:test";
import { InMemoryWorkflowRepository } from "../../src/workflows/repository.js";
import { repositoryContract } from "../helpers/workflow-repository-contract.js";

it("isolates owners, deduplicates admissions and prevents stale writes in memory", async () => {
  await repositoryContract(new InMemoryWorkflowRepository());
});
