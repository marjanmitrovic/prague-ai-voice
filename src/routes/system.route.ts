import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../auth.js';
import { getBusinessProfile, listPublicBusinesses, publicBusinessProfile, reloadBusinessProfile } from '../business/business-profile.js';
import { listBookings } from '../business/bookings.js';
import { env } from '../config/env.js';
import { callLeadEmailConfigured } from '../email/call-lead-email.js';
import { DEFAULT_BUSINESS_SLUG, getStorageInfo, resetDemoDataFromJsonSeed, safeBusinessSlug } from '../storage-postgres.js';
import { emailConfigured } from '../email.js';

function countFiles(path: string): number {
  if (!existsSync(path)) return 0;
  return readdirSync(path).filter((name) => statSync(resolve(path, name)).isFile()).length;
}

function queryBusinessSlug(query: unknown): string {
  const value = (query as Record<string, string | undefined> | undefined)?.businessSlug;
  return safeBusinessSlug(value || DEFAULT_BUSINESS_SLUG);
}

export async function systemRoute(app: FastifyInstance): Promise<void> {
  app.get('/api/system/status', async (request) => {
    const businessSlug = queryBusinessSlug(request.query);
    const profile = getBusinessProfile(businessSlug);
    const bookings = listBookings(businessSlug);
    const businesses = listPublicBusinesses();
    const storageInfo = getStorageInfo();
    const smtpConfigured = emailConfigured();
    const callLeadMailConfigured = callLeadEmailConfigured();
    const voiceGatewayTokenConfigured = Boolean(env.VOICE_GATEWAY_TOKEN);
    const adminPasswordConfigured = Boolean(env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length >= 8);

    return {
      ok: true,
      version: '5.4.1',
      mode: 'simple-admin-resilient-czech-tts',
      storage: storageInfo.mode,
      databaseUrlConfigured: storageInfo.databaseUrlConfigured,
      simpleAdminMode: true,
      simplifiedAdminDashboard: true,
      simplifiedMobileAdmin: true,
      advancedToolsCollapsed: true,
      mainAdminActions: ['callLeads', 'clients', 'telephonySetup'],
      adminPwa: '/admin-app',
      adminPwaReady: true,
      adminPwaManifest: '/admin.webmanifest',
      adminServiceWorker: '/admin-sw.js',
      adminServiceWorkerCacheVersion: '5.4.1',
      htmlNoStoreCache: true,
      sameTabAdminNavigation: true,
      pageVersionsAligned: true,
      hardTargetBlankRemoval: true,
      clientManager: '/clients',
      clientManagerReady: true,
      clientManagerDirectLinks: true,
      directClientEditorLinks: true,
      directClientActivityLinks: true,
      directTelephonySetupLinks: true,
      clientManagerActions: ['demo', 'booking', 'leads', 'editor', 'activity', 'telephonySetup', 'backup', 'csv', 'bookings'],
      telephony: 'voice-gateway-webhook-ready',
      telephonySetupWizard: '/telephony-setup',
      telephonySetupWizardReady: true,
      voiceProviderReadiness: '/voice-provider-readiness',
      voiceProviderReadinessReady: true,
      voiceProviderChecklistMode: 'single-voice-gateway-provider-readiness',
      telephonySetupMode: 'missed-call-forwarding-with-single-voice-gateway',
      operatorDirectIntegrations: false,
      staticRuntimeVersionFixed: true,
      staticAppVersion: '5.4.1',
      voiceGatewayWebhook: '/api/voice/missed-call',
      voiceWebhookTestPage: '/voice-webhook-test',
      voiceGatewayTokenConfigured,
      voiceGatewayTokenRequired: voiceGatewayTokenConfigured,
      paidApis: 'disabled',
      emailProvider: env.EMAIL_PROVIDER,
      brevoApiConfigured: Boolean(env.BREVO_API_KEY && env.BREVO_SENDER_EMAIL && env.BUSINESS_OWNER_EMAIL),
      smtpConfigured,
      emailConfigured: callLeadMailConfigured,
      adminPasswordConfigured,
      adminStaticPagesProtected: adminPasswordConfigured,
      adminLogoutEndpoint: '/api/admin/logout',
      adminDashboard: '/admin',
      adminDashboardReady: true,
      clientProfileBuilder: '/client-profile-builder',
      clientProfileBuilderReady: true,
      clientEditor: '/client-editor',
      clientEditorReady: true,
      clientActivityLog: '/client-activity',
      clientActivityApi: '/api/client-activity',
      clientActivityLogReady: true,
      clientEditorBackupBeforeSave: true,
      clientBackupRestore: true,
      clientDeleteProtection: true,
      deleteEndpoint: '/api/business-profile',
      protectedDemoSlugs: ['studio-aurora', 'barber-nova'],
      backupEndpoint: '/api/system/backup.json',
      restoreEndpoint: '/api/business-profile/restore',
      fullBusinessProfileEndpoint: '/api/business-profile/full',
      duplicateSlugProtection: true,
      businessProfileExistsEndpoint: '/api/business-profile/exists',
      safeBusinessCreateEndpoint: '/api/business-profile/create',
      clientOnboardingPack: '/client-onboarding-pack',
      clientOnboardingPackReady: true,
      ttsSafeErrorHandling: true,
      ttsTracebackHiddenFromUsers: true,
      ttsUpstream403Handled: true,
      ttsDefaultEngine: 'piper',
      ttsFallbackEngines: ['espeak-ng'],
      ttsDefaultNeedsExternalApi: false,
      ttsVerificationEndpoint: '/api/tts/self-test',
      publicNavigationCleaned: true,
      publicPages: ['/', '/sales', '/booking', '/demo-scenarios', '/sales-presentation', '/phone-connection'],
      protectedPages: ['/admin', '/admin-app', '/voice-provider-readiness', '/telephony-setup', '/client-profile-builder', '/client-editor', '/client-activity', '/client-onboarding-pack', '/clients', '/call-leads', '/production-checklist', '/voice-webhook-test', '/unknown-questions', '/website-import', '/weaknesses', '/onboarding', '/tts-test'],
      businessSlug,
      businessesCount: businesses.length,
      businesses,
      companyName: profile.companyName,
      servicesCount: profile.services.length,
      bookingsCount: bookings.length,
      activeBookingsCount: bookings.filter((booking) => booking.status === 'requested').length,
      logsCount: countFiles(resolve(process.cwd(), 'logs')),
      checks: {
        businessProfile: true,
        simpleAdminMode: true,
        simplifiedAdminDashboard: true,
        simplifiedMobileAdmin: true,
        advancedToolsCollapsed: true,
        clientManager: true,
        clientManagerActions: true,
        clientManagerDirectLinks: true,
        directClientEditorLinks: true,
        directClientActivityLinks: true,
        directTelephonySetupLinks: true,
        adminPwa: true,
        adminPwaManifest: true,
        adminServiceWorker: true,
        htmlNoStoreCache: true,
        sameTabAdminNavigation: true,
        pageVersionsAligned: true,
        hardTargetBlankRemoval: true,
        telephonySetupWizard: true,
        voiceProviderReadiness: true,
        voiceProviderChecklist: true,
        missedCallForwardingSetup: true,
        operatorDirectIntegrations: false,
        staticRuntimeVersionFixed: true,
        clientProfileBuilder: true,
        clientEditor: true,
        clientActivityLog: true,
        clientActivityApi: true,
        clientEditorBackupBeforeSave: true,
        clientBackupRestore: true,
        clientDeleteProtection: true,
        backupEndpoint: true,
        restoreEndpoint: true,
        deleteEndpoint: true,
        fullBusinessProfileEndpoint: true,
        duplicateSlugProtection: true,
        bookings: true,
        availability: true,
        conversationalBooking: true,
        czechTts: true,
        ttsSafeErrorHandling: true,
        ttsTracebackHiddenFromUsers: true,
        ttsUpstream403Handled: true,
        adminLogin: adminPasswordConfigured,
        adminLogout: true,
        adminDashboard: true,
        clientOnboardingPack: true,
        adminStaticPagesProtected: adminPasswordConfigured,
        publicNavigationCleaned: true,
        emailConfirmation: callLeadMailConfigured,
        multiBusiness: true,
        salesLanding: true,
        clientOnboarding: true,
        clientManagement: true,
        knowledgeBase: true,
        weaknessSimulator: true,
        callLeadCapture: true,
        callLeadEmail: callLeadMailConfigured,
        emailApi: Boolean(env.BREVO_API_KEY && env.BREVO_SENDER_EMAIL && env.BUSINESS_OWNER_EMAIL),
        smtp: smtpConfigured,
        voiceGatewayWebhook: true,
        voiceGatewayToken: voiceGatewayTokenConfigured,
        voiceGatewayTokenRequired: voiceGatewayTokenConfigured,
        voiceWebhookTestPage: true,
      },
    };
  });

  app.get('/api/system/backup.json', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const businessSlug = queryBusinessSlug(request.query);
    const profile = getBusinessProfile(businessSlug);
    const bookings = listBookings(businessSlug);
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="prague-ai-voice-${businessSlug}-backup.json"`)
      .send({ ok: true, exportedAt: new Date().toISOString(), businessSlug, profile, bookings });
  });

  app.post('/api/system/demo-reset', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    try {
      const businessSlug = queryBusinessSlug(request.query);
      await resetDemoDataFromJsonSeed(businessSlug);
      const profile = reloadBusinessProfile(businessSlug);
      return { ok: true, profile: publicBusinessProfile(profile), bookingsCount: 0 };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Demo reset failed';
      return reply.code(400).send({ ok: false, error: 'demo_reset_failed', message });
    }
  });
}
