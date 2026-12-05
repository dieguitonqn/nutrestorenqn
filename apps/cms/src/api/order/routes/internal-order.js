"use strict";

module.exports = {
  routes: [
    { method: "GET", path: "/internal/store-settings", handler: "api::order.order.internalSettings", config: { auth: false } },
    { method: "POST", path: "/internal/orders", handler: "api::order.order.internalCreate", config: { auth: false } },
    { method: "GET", path: "/internal/orders", handler: "api::order.order.internalList", config: { auth: false } },
    { method: "GET", path: "/internal/orders/whatsapp/:orderCode", handler: "api::order.order.internalGetWhatsApp", config: { auth: false } },
    { method: "PATCH", path: "/internal/orders/:documentId", handler: "api::order.order.internalTransition", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/receipt", handler: "api::order.order.internalIssueReceipt", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/confirmation", handler: "api::order.order.internalIssueConfirmation", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/notification", handler: "api::order.order.internalRetryNotification", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/confirmation-email", handler: "api::order.order.internalRetryConfirmationEmail", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/summary-email", handler: "api::order.order.internalRetrySummaryEmail", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/receipt-email", handler: "api::order.order.internalRetryReceiptEmail", config: { auth: false } },
    { method: "POST", path: "/internal/orders/:documentId/payment-proofs", handler: "api::order.order.internalUploadPaymentProof", config: { auth: false } },
    { method: "GET", path: "/internal/orders/:documentId/payment-proofs/:proofId", handler: "api::order.order.internalDownloadPaymentProof", config: { auth: false } }
  ]
};
