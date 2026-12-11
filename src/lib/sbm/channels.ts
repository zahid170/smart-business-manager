/** Outbound channels that are NOT connected to a provider.
 * WhatsApp uses the official wa.me link so the shopkeeper sends the message
 * themselves. Nothing is sent in bulk and nothing is sent silently.
 * Email and card collection stay explicit no-ops until credentials exist.
 */

export function whatsAppShareUrl(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "");
  const base = digits ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

export type MailMessage = { to: string; subject: string; text: string };

export async function sendEmail(_message: MailMessage): Promise<{ status: "not_configured"; detail: string }> {
  return {
    status: "not_configured",
    detail: "No email provider is configured. Password reset links and automatic emails are not sent.",
  };
}

export type PaymentIntent = {
  amount: string;
  currency: string;
  reference: string;
  description: string;
};

export async function collectOnlinePayment(
  _intent: PaymentIntent,
): Promise<{ status: "not_configured"; detail: string }> {
  return {
    status: "not_configured",
    detail:
      "No online payment provider is connected. Record cash, bank transfer, JazzCash or EasyPaisa manually. A provider can be added later without changing the ledger.",
  };
}
