import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '../../src/db/index.ts';
import {
  checkoutSessions,
  merchants,
  paymentMethodConfigs,
  paymentSubmissions,
  providerTransactions,
  receivingAccounts,
} from '../../src/db/schema.ts';
import {
  cancelPaymentIntent,
  GatewayError,
  getPaymentForMerchant,
  verifyAndConfirmPayment,
} from '../core/paymentEngine.ts';
import {
  submitCustomerTransactionReference,
  VerificationError,
} from '../core/verificationEngine.ts';
import { GATEWAY_CONFIG } from '../config/env.ts';

const router = Router();

// GET /api/checkout/:token
router.get('/:token', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const payment = await getPaymentForMerchant(session.paymentId, session.merchantId);

    const [merchantRows, provTxRows, methodRows, rcvRows, submissionRows] = await Promise.all([
      db
        .select({
          id: merchants.id,
          businessName: merchants.businessName,
          contactEmail: merchants.contactEmail,
          enabledPaymentMethods: merchants.enabledPaymentMethods,
        })
        .from(merchants)
        .where(eq(merchants.id, session.merchantId))
        .limit(1),
      db
        .select()
        .from(providerTransactions)
        .where(eq(providerTransactions.paymentId, payment.id))
        .orderBy(desc(providerTransactions.createdAt))
        .limit(1),
      db
        .select()
        .from(paymentMethodConfigs)
        .where(eq(paymentMethodConfigs.code, payment.paymentMethod))
        .limit(1),
      payment.receivingAccountId
        ? db
            .select({
              id: receivingAccounts.id,
              displayName: receivingAccounts.displayName,
              accountNumber: receivingAccounts.accountNumberOrIdentifier,
              accountNumberMasked: receivingAccounts.accountNumberMasked,
              accountType: receivingAccounts.accountType,
              instructions: receivingAccounts.instructions,
              checkoutInstructions: receivingAccounts.checkoutInstructions,
              qrImageDataUrl: receivingAccounts.qrImageDataUrl,
            })
            .from(receivingAccounts)
            .where(eq(receivingAccounts.id, payment.receivingAccountId))
            .limit(1)
        : Promise.resolve([]),
      db
        .select({
          id: paymentSubmissions.id,
          trxId: paymentSubmissions.trxId,
          senderPhone: paymentSubmissions.senderPhone,
          submittedAmountDecimal: paymentSubmissions.submittedAmountDecimal,
          currency: paymentSubmissions.currency,
          transactionAt: paymentSubmissions.transactionAt,
          receiptNote: paymentSubmissions.receiptNote,
          receiptImageValidated: paymentSubmissions.receiptImageValidated,
          status: paymentSubmissions.status,
          createdAt: paymentSubmissions.createdAt,
        })
        .from(paymentSubmissions)
        .where(eq(paymentSubmissions.paymentId, payment.id))
        .orderBy(desc(paymentSubmissions.createdAt)),
    ]);

    const merchant = merchantRows[0];
    const provTx = provTxRows[0];
    const methodConfig = methodRows[0];
    const receivingAccount = rcvRows[0] ?? null;

    const qrPayload =
      typeof provTx?.responsePayloadRedacted?.qrPayload === 'string'
        ? provTx.responsePayloadRedacted.qrPayload
        : null;

    let qrSvg: string | null = null;
    if (qrPayload) {
      qrSvg = await QRCode.toString(qrPayload, {
        type: 'svg',
        margin: 1,
        width: 220,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    }

    return res.json({
      session: {
        id: session.id,
        token: session.token,
        status: payment.status === 'expired' ? 'expired' : session.status,
        selectedMethod: session.selectedMethod,
        expiresAt: session.expiresAt.toISOString(),
      },
      merchant: {
        id: merchant?.id ?? session.merchantId,
        businessName: merchant?.businessName ?? 'Merchant',
        enabledPaymentMethods: merchant?.enabledPaymentMethods ?? ['bkash', 'nagad', 'rocket', 'banglaqr', 'bank_transfer'],
      },
      supportEmail: GATEWAY_CONFIG.supportEmail,
      paymentMethodConfig: methodConfig
        ? {
            code: methodConfig.code,
            displayName: methodConfig.displayName,
            category: methodConfig.category,
            defaultInstructions: methodConfig.defaultInstructions,
            automaticVerificationAvailable: methodConfig.automaticVerificationAvailable,
          }
        : {
            code: payment.paymentMethod,
            displayName: payment.paymentMethod.toUpperCase(),
            category: 'custom',
            defaultInstructions: 'Transfer the exact BDT amount to the assigned receiving account and submit your TrxID.',
            automaticVerificationAvailable: false,
          },
      receivingAccount: receivingAccount
        ? {
            ...receivingAccount,
            instructions: receivingAccount.checkoutInstructions || receivingAccount.instructions,
          }
        : null,
      submissions: submissionRows,
      payment: {
        id: payment.id,
        merchantOrderRef: payment.merchantOrderRef,
        amount: payment.amountDecimal,
        currency: payment.currency,
        status: payment.status,
        verificationStatus: payment.verificationStatus,
        verificationMethod: payment.verificationMethod,
        submittedTrxId: payment.submittedTrxId,
        paymentMethod: payment.paymentMethod,
        environment: payment.environment,
        isSimulated: payment.isSimulated,
        description: payment.description,
        originDomain: payment.originDomain,
        customerName: payment.customerName,
        returnUrl: payment.returnUrl,
        cancelUrl: payment.cancelUrl,
        paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
      },
      provider: {
        code: payment.providerCode,
        externalRef: provTx?.externalRef ?? null,
        qrPayload,
        qrSvg,
        qrStandardLabel:
          typeof provTx?.responsePayloadRedacted?.qrStandardLabel === 'string'
            ? provTx.responsePayloadRedacted.qrStandardLabel
            : payment.environment === 'test'
            ? 'SANDBOX SIMULATION — TEST ENVIRONMENT ONLY'
            : 'DIRECT RECEIVING ACCOUNT TRANSFER',
      },
    });
  } catch (err) {
    if (err instanceof GatewayError || err instanceof VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout load error:', err);
    return res.status(500).json({ error: 'Unable to load checkout session.' });
  }
});

// POST /api/checkout/:token/submit — Customer submits TrxID + transfer details
router.post('/:token/submit', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }
    if (session.status === 'cancelled') {
      return res.status(409).json({ error: 'Checkout session has been cancelled.' });
    }

    const payment = await getPaymentForMerchant(session.paymentId, session.merchantId);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    const result = await submitCustomerTransactionReference({
      paymentId: payment.id,
      merchantId: session.merchantId,
      trxId: typeof body.trxId === 'string' ? body.trxId : '',
      senderPhone: typeof body.senderPhone === 'string' ? body.senderPhone : null,
      submittedAmount: (body.submittedAmount as string | number) ?? payment.amountDecimal,
      transactionAt: typeof body.transactionAt === 'string' ? body.transactionAt : new Date(),
      receiptNote: typeof body.receiptNote === 'string' ? body.receiptNote : null,
      receiptDataUrl: typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl : null,
      ipAddress: req.ip || null,
    });

    return res.status(201).json({
      submission: {
        id: result.submission.id,
        trxId: result.submission.trxId,
        status: result.submission.status,
        submittedAmount: result.submission.submittedAmountDecimal,
      },
      payment: {
        id: result.updatedPayment.id,
        status: result.updatedPayment.status,
        verificationStatus: result.updatedPayment.verificationStatus,
      },
    });
  } catch (err) {
    if (err instanceof GatewayError || err instanceof VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout TrxID submit error:', err);
    return res.status(500).json({ error: 'Unable to submit transaction reference.' });
  }
});

// POST /api/checkout/:token/pay — Sandbox test simulation ONLY
router.post('/:token/pay', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const payment = await getPaymentForMerchant(session.paymentId, session.merchantId);
    if (payment.environment !== 'test') {
      return res.status(403).json({
        error: 'Simulated payment confirmation is prohibited in live mode. Submit your TrxID for verification.',
        code: 'live_simulation_forbidden',
      });
    }

    const action = req.body?.outcome === 'fail' ? 'fail' : 'approve';
    const updated = await verifyAndConfirmPayment({
      paymentId: session.paymentId,
      actorType: 'checkout_customer',
      actorId: session.id,
      action,
    });

    return res.json({
      paymentId: updated.id,
      status: updated.status,
      isSimulated: updated.isSimulated,
      returnUrl: updated.returnUrl,
      paidAt: updated.paidAt ? updated.paidAt.toISOString() : null,
    });
  } catch (err) {
    if (err instanceof GatewayError || err instanceof VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout confirm error:', err);
    return res.status(500).json({ error: 'Unable to confirm payment.' });
  }
});

// POST /api/checkout/:token/cancel
router.post('/:token/cancel', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const updated = await cancelPaymentIntent({
      paymentId: session.paymentId,
      merchantId: session.merchantId,
      actorType: 'checkout_customer',
      actorId: session.id,
    });

    return res.json({
      paymentId: updated.id,
      status: updated.status,
      cancelUrl: updated.cancelUrl,
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout cancel error:', err);
    return res.status(500).json({ error: 'Unable to cancel payment.' });
  }
});

export default router;
