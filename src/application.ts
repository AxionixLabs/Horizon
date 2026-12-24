import { createPlantClimateModule } from "./plants/climate-module.js";
import { createPlantSuggestionModule, plantSuggestionCapability } from "./plants/suggestion-module.js";
import { createPlantModule } from "./plants/module.js";
import { InMemoryPlantRepository } from "./plants/repository.js";
import { PostgresPlantRepository } from "./plants/postgres-repository.js";
import { createOvertimeModule } from "./overtime/module.js";
import { InMemoryOvertimeRepository, PostgresOvertimeRepository } from "./overtime/repository.js";
import { createWorkflowFrameworkModule } from "./workflows/module.js";
import { InMemoryWorkflowRepository, PostgresWorkflowRepository } from "./workflows/repository.js";
import { PersonalTaskFacts } from "./work-facts/task-activity.js";
import { createAiSettingsModule } from "./ai-settings/module.js";
import { IrisSettingsService } from "./ai-settings/iris-service.js";
import { IrisLab } from "./ai-settings/iris-lab.js";
import { IrisKey } from "./ai-settings/iris-key.js";
import { MemoryIrisRepository, PostgresIrisRepository } from "./ai-settings/iris-repository.js";
import { loadAiConfig } from "./ai/config.js";
import { AiSettingsService } from "./ai-settings/service.js";
import { InMemoryAiSettingsRepository, PostgresAiSettingsRepository } from "./ai-settings/repository.js";
import { overtimeDraftCapability } from "./overtime/draft-module.js";
import { createOvertimeReminderModule } from "./overtime/reminder-module.js";
import type { Config } from "./config.js";
import type { RelayModule } from "./core/module.js";
import { RelayRuntime } from "./core/runtime.js";
import { createEventHistoryModule } from "./events/module.js";
import { InMemoryEventRepository, PostgresEventRepository } from "./events/repository.js";
import { createApplicationNotificationModule } from "./notification-assembly.js";
import { InMemoryNotificationTaskRepository, PostgresNotificationTaskRepository } from "./notifications/repository.js";
import { PostgresDatabase } from "./storage/database.js";
import { createStorageModule } from "./storage/module.js";
import { createTestManagementModule } from "./testing/module.js";
import { InMemoryTestRunRepository, PostgresTestRunRepository } from "./testing/repository.js";
import { createQaReportModule } from "./reporting/module.js";
import { InMemoryQaReportRepository, PostgresQaReportRepository } from "./reporting/repository.js";
import { ZentaoClient } from "./reporting/zentao.js";
import { createWebTaskSyncModule } from "./task-sync/module.js";
import { InMemoryWebTaskSyncRepository, PostgresWebTaskSyncRepository } from "./task-sync/repository.js";

import { createPublicationReviewModule } from "./publication-review/module.js";
import { createAiModule } from "./ai/module.js";
import { createAgentModule } from "./agent/module.js";
import { InMemoryAgentRepository, PostgresAgentRepository } from "./agent/repository.js";
import { createPipelineEvidenceModule } from "./pipeline/module.js";
import { InMemoryPipelineRepository, PostgresPipelineRepository } from "./pipeline/repository.js";
import { createZentaoStatisticsModule } from "./zentao-statistics/module.js";
import { InMemoryStatisticsRepository, PostgresStatisticsRepository } from "./zentao-statistics/repository.js";
import { createZentaoWebhookModule } from "./zentao-webhook/module.js";
import { InMemoryZentaoWebhookRepository, PostgresZentaoWebhookRepository } from "./zentao-webhook/repository.js";
import { createZentaoBugsEventsModule } from "./zentao-bugs-events/module.js";
import { HttpZentaoBugsClient, productKeys } from "./zentao-bugs-events/client.js";
import { InMemoryLogSubmissionRepository, PostgresLogSubmissionRepository } from "./zentao-bugs-events/submission-repository.js";
import { createDeskflowUpdateModule } from "./deskflow-update/module.js";
import { createDingTalkMcpSessionModule } from "./dingtalk-mcp/module.js";
import { createReleaseTestingModule } from "./release-testing/module.js";
import { createAssignmentNotificationModule } from "./release-testing/assignment-module.js";
import { createTaskNotificationModule } from "./release-testing/notification-module.js";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "./release-testing/repository.js";
import { observeReleaseRepository } from "./release-testing/observable-repository.js";
import { createConfiguredTestReportsModule } from "./test-reports/module.js";
import { InMemoryTestReportRepository, PostgresTestReportRepository } from "./test-reports/repository.js";

import { createManagementUiModule } from "./management-ui/module.js";
import { SecurityService } from "./security/service.js";
import { createSecurityModule } from "./security/module.js";
import { InMemorySecurityRepository, PostgresSecurityRepository } from "./security/repository.js";
import { loadAuthConfig } from "./security/auth-config.js";
import { createPhoneLoanModule } from "./phone-loans/module.js";
import { createDeviceAssetsModule } from "./device-assets/module.js";
import { DeviceAssetService } from "./device-assets/service.js";
import { DeviceAssetClientService } from "./device-assets/client-service.js";
import { InMemoryDeviceAssetClientSettingsRepository, PostgresDeviceAssetClientSettingsRepository } from "./device-assets/client-repository.js";
import { InMemoryDeviceSerialRepository, PostgresDeviceSerialRepository } from "./device-assets/repository.js";
import { InMemoryPhoneLoanRepository, PostgresPhoneLoanRepository } from "./phone-loans/repository.js";
import { PhoneLoanService } from "./phone-loans/service.js";
import { InMemoryNotificationTemplateRepository, PostgresNotificationTemplateRepository } from "./phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "./phone-loans/template-service.js";

export type RelayApplication = RelayRuntime;

function phoneLoanGroupReady(config: Config): boolean {
  return config.phoneLoanNotifications?.enabled ?? false;
}

export function createRelayApplication(modules: Iterable<RelayModule> = []): RelayApplication {
  const runtime = new RelayRuntime();
  for (const module of modules) runtime.register(module);
  return runtime;
}

export function createDefaultRelayApplication(config: Config): RelayApplication {
  const database = config.storage.driver === "postgres" ? new PostgresDatabase(config.storage.databaseUrl) : undefined;
  const eventRepository = database ? new PostgresEventRepository(database) : new InMemoryEventRepository();
  const notificationRepository = database
    ? new PostgresNotificationTaskRepository(database) : new InMemoryNotificationTaskRepository();
  const testRunRepository = database ? new PostgresTestRunRepository(database) : new InMemoryTestRunRepository();
  const releaseTestingRepository = observeReleaseRepository(database ? new PostgresReleaseTestingRepository(database) : new InMemoryReleaseTestingRepository());
  const testReportRepository = database ? new PostgresTestReportRepository(database) : new InMemoryTestReportRepository();
  const securityService = new SecurityService(config.auth ?? loadAuthConfig({}),
    database ? new PostgresSecurityRepository(database) : new InMemorySecurityRepository(), () => releaseTestingRepository.listPersonnel());
  const plantRepository = database ? new PostgresPlantRepository(database) : new InMemoryPlantRepository();
  const aiSettings = new AiSettingsService(database ? new PostgresAiSettingsRepository(database) : new InMemoryAiSettingsRepository(),
    [overtimeDraftCapability(() => Boolean(config.ai?.enabled)), plantSuggestionCapability(() => Boolean(config.ai?.enabled && config.ai.apiKey))]);
  const modules: RelayModule[] = [];
  const aiModule = createAiModule(config);
  const submissions = database ? new PostgresLogSubmissionRepository(database) : new InMemoryLogSubmissionRepository();
  const aiConfig = config.ai ?? loadAiConfig({});
  const iris = new IrisSettingsService(database ? new PostgresIrisRepository(database) : new MemoryIrisRepository(),
    aiConfig, () => releaseTestingRepository.listProjects(),
    config.zentaoBugsEvents?.submissionKey ? new IrisKey(config.zentaoBugsEvents.submissionKey) : undefined);
  if (database) modules.push(createStorageModule(database));
  modules.push(
    createSecurityModule(securityService),
    createEventHistoryModule(eventRepository),
    createApplicationNotificationModule(config, notificationRepository, releaseTestingRepository),
    aiModule,
    createAiSettingsModule(aiSettings, iris, new IrisLab(iris, aiModule.service, aiConfig, submissions)),
    createWorkflowFrameworkModule(Boolean(config.ai)),
  );
  if (config.zentaoBugsEvents) {
    if (database && !config.zentaoBugsEvents.submissionKey) throw new Error("ZENTAO_BUGS_SUBMISSION_KEY is required for persistent submission tasks");
    modules.push(createZentaoBugsEventsModule(config.zentaoBugsEvents,
      new HttpZentaoBugsClient(config.zentaoBugsEvents),
      submissions,
      config.ai, async product => {
        const settings = await iris.resolve(product, productKeys);
        if (!settings) return undefined;
        return { prompt: settings.prompt, instructions: settings.instructions,
          manualGenerate: (input, signal) => aiModule.service.generate(input, signal, settings.manualProfile),
          generate: (input, signal) => aiModule.service.generate(input, signal, settings.profile) };
      }, () => releaseTestingRepository.listProjects(), async () => (await iris.read()).ticketTemplates ?? []));
  }
  if (config.deskflowUpdate) modules.push(createDeskflowUpdateModule(config.deskflowUpdate, "data/iris-update"));
  if (config.dingTalkMcpSession) modules.push(createDingTalkMcpSessionModule(config.dingTalkMcpSession));
  const phoneLoanTemplates = new PhoneLoanTemplateService(database
    ? new PostgresNotificationTemplateRepository(database) : new InMemoryNotificationTemplateRepository());
  const deviceSerialRepository = database
    ? new PostgresDeviceSerialRepository(database) : new InMemoryDeviceSerialRepository();
  const phoneLoanService = new PhoneLoanService(
    database ? new PostgresPhoneLoanRepository(database) : new InMemoryPhoneLoanRepository(),
    phoneLoanTemplates, undefined,
    { notificationsEnabled: config.phoneLoanNotifications?.enabled ?? false,
      groupChannelAvailable: phoneLoanGroupReady(config) },
    deviceSerialRepository);
  const deviceAssetClients = new DeviceAssetClientService(
    database ? new PostgresDeviceAssetClientSettingsRepository(database) : new InMemoryDeviceAssetClientSettingsRepository());
  const zentaoDirectoryConfig = config.qaReport ?? config.webQaReport;
  const zentaoUsers = zentaoDirectoryConfig ? async () => {
    const client = new ZentaoClient(zentaoDirectoryConfig);
    await client.authenticate();
    return client.users();
  } : undefined;
  modules.push(
    createPipelineEvidenceModule(config, database ? new PostgresPipelineRepository(database) : new InMemoryPipelineRepository()),
    createManagementUiModule(),
    createPhoneLoanModule(phoneLoanService, phoneLoanTemplates, releaseTestingRepository, config.phoneLoanNotifications),
    createPlantModule(plantRepository),
    createPlantClimateModule(config.plantClimate),
    createPlantSuggestionModule(plantRepository, aiSettings, id => securityService.resolvePrincipal(id), config.ai),
    createDeviceAssetsModule(
      new DeviceAssetService(phoneLoanService, deviceSerialRepository,
        () => releaseTestingRepository.listPersonnel()),
      deviceAssetClients, zentaoUsers),
    createOvertimeModule(database ? new PostgresOvertimeRepository(database) : new InMemoryOvertimeRepository(), config.ai ? {
      ai: config.ai, settings: aiSettings, repository: database ? new PostgresWorkflowRepository(database) : new InMemoryWorkflowRepository(),
      facts: new PersonalTaskFacts(releaseTestingRepository), resolvePrincipal: id => securityService.resolvePrincipal(id),
    } : undefined),
    createOvertimeReminderModule({ enabled: Boolean(database && config.notificationQueue.driver === "redis" && config.releaseTesting?.notifications?.publicUrl),
      publicUrl: config.releaseTesting?.notifications?.publicUrl, calendarFile: config.qaReport?.calendarFile ?? config.webQaReport?.calendarFile,
      calendarCacheDir: config.qaReport?.calendarCacheDir ?? config.webQaReport?.calendarCacheDir }),
    createTestManagementModule(testRunRepository),
    createReleaseTestingModule(releaseTestingRepository, config.releaseTesting),
    createAssignmentNotificationModule(releaseTestingRepository, notificationRepository, config.releaseTesting?.assignmentNotifications),
    createTaskNotificationModule(releaseTestingRepository, notificationRepository, config.releaseTesting?.notifications ?? { enabled: false }, testReportRepository),
    createConfiguredTestReportsModule(config, { repository: testReportRepository, releaseRepository: releaseTestingRepository }),
    createPublicationReviewModule(config),
    createQaReportModule(config, undefined, database ? new PostgresQaReportRepository(database) : new InMemoryQaReportRepository()),
    createWebTaskSyncModule(config, database ? new PostgresWebTaskSyncRepository(database) : new InMemoryWebTaskSyncRepository()),
    createZentaoStatisticsModule(config, database ? new PostgresStatisticsRepository(database) : new InMemoryStatisticsRepository()),
    createZentaoWebhookModule(config, database ? new PostgresZentaoWebhookRepository(database) : new InMemoryZentaoWebhookRepository()),
  );
  if (config.agent?.enabled) modules.push(createAgentModule(config,
    database ? new PostgresAgentRepository(database) : new InMemoryAgentRepository()));
  return createRelayApplication(modules).setAuthenticator(securityService);
}
