import { Router } from "express";
import multer from "multer";
import { authMiddleware, offboardingAuthMiddleware } from "../middlewares/auth.middleware.js";
import {
  getNumberRequests,
  createNumberRequest,
  getAccounts,
  getAccountMessagingLimits,
  getAccountQualityHistory,
  getCrmAccountMessagingLimits,
  addMetaAccount,
  deleteAccount,
  getAccountDiagnostics,
  getBusinessProfile,
  updateBusinessProfile,
  getTemplates,
  getTemplateContext,
  validateTemplate,
  createTemplate,
  deleteTemplate,
  getTemplateLibrary,
  recordOnboardingEvent,
} from "../controllers/whatsapp.controller.js";

import {
  confirmWhatsAppMetaRemoval,
  exportWhatsAppHistory,
  listWhatsAppOffboarding,
  requireWhatsAppAdmin,
} from "../controllers/whatsappOffboarding.controller.js";

const router = Router();
const offboardingAuth = [offboardingAuthMiddleware, requireWhatsAppAdmin];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

// Base path: /api/whatsapp

router.post("/onboarding-events", authMiddleware, recordOnboardingEvent);

router.get("/number-requests", authMiddleware, getNumberRequests);
router.post("/number-requests", authMiddleware, createNumberRequest);

router.get("/accounts", authMiddleware, getAccounts);
router.get("/accounts/:id/messaging-limits", authMiddleware, getAccountMessagingLimits);
router.get("/accounts/:id/quality-history", authMiddleware, getAccountQualityHistory);
router.get("/crm/accounts/:id/messaging-limits", getCrmAccountMessagingLimits);
router.post("/accounts/meta", authMiddleware, addMetaAccount);
router.get("/offboarding", ...offboardingAuth, listWhatsAppOffboarding);
router.get("/offboarding/:id/history", ...offboardingAuth, exportWhatsAppHistory);
router.post("/offboarding/:id/confirm-meta-removal", ...offboardingAuth, confirmWhatsAppMetaRemoval);
router.delete("/accounts/:id", ...offboardingAuth, deleteAccount);
router.get("/accounts/:id/diagnostics", authMiddleware, getAccountDiagnostics);
router.get(
  "/accounts/:id/business-profile",
  authMiddleware,
  getBusinessProfile,
);
router.patch(
  "/accounts/:id/business-profile",
  authMiddleware,
  upload.single("profile_picture"),
  updateBusinessProfile,
);

router.get("/templates", authMiddleware, getTemplates);
router.get("/template-context", authMiddleware, getTemplateContext);
router.get("/templates/library", authMiddleware, getTemplateLibrary);
router.post("/templates/validate", authMiddleware, validateTemplate);
router.post(
  "/templates",
  authMiddleware,
  upload.single("file"),
  createTemplate,
);
router.delete("/templates/:name", authMiddleware, deleteTemplate);

export default router;
