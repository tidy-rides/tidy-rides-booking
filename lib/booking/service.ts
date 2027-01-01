import { dropoffAt } from "@/lib/booking/appointment-times";
import { createHash } from "node:crypto";
import { and, asc, count, eq, gt, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings, catalog, catalogItemExtras, serviceAreas, users, type BookingLine } from "@/lib/db/schema";
import { allUsZipsEnabled, customerZip, nationwideWindowZip } from "./coverage";
import { contractorZips } from "@/lib/db/operations";
import { availableStaff, staffCapacityEnabled, staffForWindow } from "./staffing";
import { pickupAndDeliveryService } from "./fulfillment";
import { availablePromo, promoCodeInput } from "./promo";
import { itemTotal, maxMoney, maxTip, promoDiscount, taxFor } from "./price";
import { bookingConfig } from "./config";
import { isSmsPhoneNumber, isUsPhoneNumber, normalizePhoneNumber } from "./phone";
import { paymentMethods, checkout, directPayment, stripePublishableKey } from "@/lib/integrations/payments";
import { dispatchBookingNotifications, queueContractorAssignment, queueCustomerConfirmation } from "@/lib/integrations/notifications";
import { ensureBookingLink } from "./booking-links";
import { appOrigin, smsEnabled } from "@/lib/integrations/providers";

const uuid = z.uuid();
export const coverageQuery = z.object({ zip: customerZip, serviceId: uuid });
export const bookingInput = coverageQuery.extend({
  requestId: uuid,
  paymentMethod: z.enum(["cash", "card"]).optional(),
  checkoutMode: z.enum(["hosted", "elements", "intent"]).optional(),
  windowId: uuid,
  frequencyId: uuid.optional(),
  items: z.array(z.object({
    id: uuid, quantity: z.number().int().min(1).max(100), makeModels: z.array(z.string().trim().min(1).max(200)).max(100).optional(), unitExtras: z.array(z.array(uuid).max(50)).max(100).optional(),
  })).min(1).max(100),
  tip: z.number().int().min(0).max(maxTip).default(0),
  extras: z.array(uuid).max(100).optional(),
  promoCode: promoCodeInput.optional(),
  expectedTotal: z.number().int().min(0).max(2147483647),
  name: z.string().trim().min(1).max(160),
  email: z.email().max(254).transform((email) => email.toLowerCase()),
  phone: z.string().trim().min(7).max(32).transform(normalizePhoneNumber).refine(isUsPhoneNumber, "Enter a US phone number."),
  address: z.string().trim().min(1).max(500),
  secondaryEmail: z.email().max(254).optional(),
  secondaryPhone: z.string().trim().min(7).max(32).transform(normalizePhoneNumber).refine(isUsPhoneNumber, "Enter a US phone number.").optional(),
  apartment: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(2000),
  smsConsent: z.boolean(),
  termsAccepted: z.literal(true),
  termsUrl: z.url(),
  termsVersion: z.string().min(1).max(64),
});

export const adminBookingInput = bookingInput.extend({ termsAccepted: z.boolean(), offlinePaid: z.boolean().default(false) });

export class BookingError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function listCatalog() {
  return getDb().select().from(catalog).where(and(eq(catalog.active, true), or(ne(catalog.kind, "service"), pickupAndDeliveryService)))
    .orderBy(asc(catalog.sortOrder), asc(catalog.name), asc(catalog.id));
}

export function listItemExtras() {
  return getDb().select().from(catalogItemExtras);
}

export async function listWindows({ zip, serviceId }: z.infer<typeof coverageQuery>) {
  const db = getDb();
  const [area] = await db.select().from(serviceAreas).where(and(eq(serviceAreas.zip, zip), eq(serviceAreas.active, true)));
  const nationwide = allUsZipsEnabled();
  if (!area && !nationwide) return { covered: false, windows: [] };
  if (staffCapacityEnabled()) {
    const [contractor] = await db.select({ id: contractorZips.employeeId }).from(contractorZips)
      .innerJoin(users, eq(users.id, contractorZips.employeeId))
      .where(and(eq(contractorZips.zip, zip), eq(users.role, "employee"), eq(users.active, true))).limit(1);
    if (!contractor) return { covered: false, windows: [] };
  }
  const windows = await db.select({
    id: appointmentWindows.id, startsAt: appointmentWindows.startsAt, endsAt: appointmentWindows.endsAt,
  }).from(appointmentWindows)
    .innerJoin(catalog, eq(catalog.id, appointmentWindows.serviceId))
    .where(and(
      or(area ? eq(appointmentWindows.zip, zip) : undefined, nationwide ? eq(appointmentWindows.zip, nationwideWindowZip) : undefined),
      eq(appointmentWindows.serviceId, serviceId),
      eq(appointmentWindows.active, true), eq(catalog.active, true), eq(catalog.kind, "service"), pickupAndDeliveryService,
      gt(appointmentWindows.startsAt, new Date()),
      staffCapacityEnabled() ? sql`exists (${availableStaff(appointmentWindows.startsAt, appointmentWindows.endsAt, zip)})` : sql`${appointmentWindows.capacity} > (
        select count(*) from ${bookings}
        where ${bookings.windowId} = ${appointmentWindows.id} and ${bookings.status} <> 'cancelled'
      )`,
    )).orderBy(asc(appointmentWindows.startsAt)).limit(2000);
  return { covered: true, windows: windows.map((window) => ({ ...window, dropoff: dropoffAt(window.startsAt) })) };
}

export async function reserve(input: z.infer<typeof bookingInput> | z.infer<typeof adminBookingInput>, admin?: { actorId: string; offlinePaid: boolean }) {
  const config = bookingConfig();
  const method = input.paymentMethod ?? "cash";
  if (!config || (admin ? method === "card" && (!paymentMethods().card || !stripePublishableKey()) : !paymentMethods()[method])) throw new BookingError("That payment method is currently unavailable.", 503);
  if (admin && (input.checkoutMode || (method === "card" && admin.offlinePaid))) throw new BookingError("Invalid admin payment selection.", 400);
  if ((!admin || method === "cash") && !input.termsAccepted) throw new BookingError("Confirm that the customer accepted the booking terms.", 422);
  if ((input.checkoutMode === "elements" || input.checkoutMode === "intent") && (method !== "card" || !stripePublishableKey())) {
    throw new BookingError("Card payment on this page is currently unavailable. Reload the form.", 422);
  }
  if (input.smsConsent && !smsEnabled()) {
    throw new BookingError("SMS notifications are currently unavailable. Uncheck SMS updates to continue with email.", 503);
  }
  if (input.smsConsent && !isSmsPhoneNumber(input.phone)) {
    throw new BookingError("Enter a valid 10-digit US phone number or an international number with its country code to receive SMS.", 422);
  }
  const requestHash = createHash("sha256").update(JSON.stringify({ ...(input.tip === 0 ? { ...input, tip: undefined } : input), ...(admin ? { adminCreated: true } : {}) })).digest("hex");

  let notifyContractor = false;
  let notifyCustomer = false;
  const booking = await getDb().transaction(async (tx) => {
    if (admin || staffCapacityEnabled()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.requestId}, 0))`);
    if (admin) {
      const [actor] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, admin.actorId), eq(users.role, "admin"), eq(users.active, true))).for("share");
      if (!actor) throw new BookingError("Admin access required.", 403);
    }
    const [prior] = await tx.select().from(bookings)
      .where(eq(bookings.requestId, input.requestId));
    if (prior) {
      if (prior.requestHash !== requestHash) throw new BookingError("Refresh the form before submitting another booking.", 409);
      return prior;
    }
    if (config.termsUrl !== input.termsUrl || config.termsVersion !== input.termsVersion) throw new BookingError("The terms have changed. Reload the form to review them.", 409);

    const [window] = await tx.select().from(appointmentWindows).where(and(
      eq(appointmentWindows.id, input.windowId),
      or(eq(appointmentWindows.zip, input.zip), allUsZipsEnabled() ? eq(appointmentWindows.zip, nationwideWindowZip) : undefined),
      eq(appointmentWindows.serviceId, input.serviceId), eq(appointmentWindows.active, true),
    )).for("update");
    if (!window || window.startsAt <= new Date()) throw new BookingError("Choose another appointment window.", 409);

    const [area] = await tx.select().from(serviceAreas).where(and(
      eq(serviceAreas.zip, input.zip), eq(serviceAreas.active, true),
    )).for("share");
    if (!area && (window.zip !== nationwideWindowZip || !allUsZipsEnabled())) {
      throw new BookingError("This ZIP is outside the service area.", 422);
    }

    let employeeId: string | undefined;
    if (staffCapacityEnabled()) {
      const [available] = (await tx.execute<{ id: string }>(sql`${staffForWindow(window, input.zip)} limit 1`)).rows;
      if (!available) throw new BookingError("No contractors are available for that window. Choose another time.", 409);
      employeeId = available.id;
    } else {
      const [{ occupied }] = await tx.select({ occupied: count() }).from(bookings)
        .where(and(eq(bookings.windowId, window.id), ne(bookings.status, "cancelled")));
      if (occupied >= window.capacity) throw new BookingError("That window is full. Check availability again.", 409);
    }

    if (input.extras?.length) throw new BookingError("Attach extras to individual items before booking.", 422);
    const requested = [
      { id: input.serviceId, kind: "service", quantity: 1 },
      ...(input.frequencyId ? [{ id: input.frequencyId, kind: "frequency", quantity: 1 }] : []),
      ...input.items.map(({ id, quantity }) => ({ id, quantity, kind: "item" })),
    ];
    const mainIds = requested.map(({ id }) => id);
    if (new Set(mainIds).size !== mainIds.length) throw new BookingError("A catalog entry was selected twice.", 422);
    for (const item of input.items) {
      if (item.unitExtras && item.unitExtras.length !== item.quantity) {
        throw new BookingError("Choose extras for individual items in your booking.", 422);
      }
      if (item.unitExtras?.some((ids) => new Set(ids).size !== ids.length)) {
        throw new BookingError("An extra can only be selected once for each item.", 422);
      }
    }
    const extraIds = input.items.flatMap((item) => item.unitExtras?.flat() ?? []);
    if (extraIds.length > 1000) throw new BookingError("Too many extras in one booking.", 422);
    const ids = [...new Set([...mainIds, ...extraIds])];
    const rows = await tx.select().from(catalog).where(and(eq(catalog.active, true), inArray(catalog.id, ids),
      or(ne(catalog.kind, "service"), pickupAndDeliveryService)))
      .orderBy(asc(catalog.id)).for("share");
    const catalogById = new Map(rows.map((row) => [row.id, row]));
    const lines = requested.map(({ id, kind, quantity }): BookingLine => {
      const row = catalogById.get(id);
      if (!row || row.kind !== kind || quantity > row.maxQuantity) {
        throw new BookingError("A selection is unavailable. Reload the form to check the catalog.", 422);
      }
      const item = input.items.find((entry) => entry.id === id);
      if (kind === "item" && ((row.requiresMakeModel && !item?.makeModels) ||
          (item?.makeModels && item.makeModels.length !== quantity))) {
        throw new BookingError("Enter the make and model for each selected item.", 422);
      }
      const lineTotal = itemTotal(row.price, quantity, kind === "item" ? row.quantityPrices : []);
      return { id, name: row.name, quantity, unitPrice: row.price, lineTotal, makeModels: item?.makeModels };
    });
    const itemExtraLinks = extraIds.length ? await tx.select().from(catalogItemExtras).where(and(
      inArray(catalogItemExtras.itemId, input.items.map((item) => item.id)),
      inArray(catalogItemExtras.extraId, [...new Set(extraIds)]),
    )) : [];
    const assignedExtras = new Set(itemExtraLinks.map(({ itemId, extraId }) => itemId + ":" + extraId));
    for (const item of input.items) {
      const parent = catalogById.get(item.id)!;
      for (const [index, extras] of (item.unitExtras ?? []).entries()) {
        for (const id of extras) {
          const extra = catalogById.get(id);
          if (!extra || extra.kind !== "extra" || !assignedExtras.has(item.id + ":" + id)) {
            throw new BookingError("An extra is no longer available for that item. Reload the form to check available extras.", 422);
          }
          lines.push({
            id, name: extra.name, quantity: 1, unitPrice: extra.price,
            attachedTo: { itemId: item.id, itemName: parent.name, unit: index + 1 },
          });
        }
      }
    }
    const subtotal = lines.reduce((sum, line) => sum + (line.lineTotal ?? line.quantity * line.unitPrice), 0);
    if (!Number.isSafeInteger(subtotal) || subtotal > maxMoney) throw new BookingError("The total exceeds the supported amount.", 422);
    const promo = input.promoCode ? await availablePromo(tx, input.promoCode, config.currency, true) : null;
    if (input.promoCode && !promo) throw new BookingError("That promo code is no longer available. Remove it or apply another code.", 409);
    const discountAmount = promoDiscount(subtotal, promo);
    const tax = taxFor(subtotal - discountAmount, config.taxBasisPoints);
    const total = subtotal - discountAmount + tax + input.tip;
    if (total > maxMoney) throw new BookingError("The total exceeds the supported amount.", 422);
    const transportFee = catalogById.get(input.serviceId)!.price;
    const repeatMonths = input.frequencyId ? catalogById.get(input.frequencyId)!.repeatMonths : 0;
    if (total !== input.expectedTotal) throw new BookingError("The price changed. Reload the form to review it.", 409);

    const free = total === 0 && Boolean(promo);
    const card = method === "card" && !free;
    if (free && !input.termsAccepted) throw new BookingError("Confirm that the customer accepted the booking terms.", 422);
    if (card && (total === 0 || (!admin && window.startsAt.getTime() < Date.now() + 46 * 60_000))) {
      throw new BookingError("Card checkout requires a positive total and a later appointment. Choose another option.", 422);
    }
    const [customer] = await tx.select({ id: users.id }).from(users).where(and(
      eq(users.email, input.email), eq(users.role, "customer"), isNotNull(users.emailVerifiedAt),
    ));
    const draft = Boolean(admin && !free && (card || !admin.offlinePaid));
    const [created] = await tx.insert(bookings).values({
      adminCreated: Boolean(admin), termsAcceptedAt: input.termsAccepted && !(admin && card) ? new Date() : null,
      paidAt: free || (admin && !card && admin.offlinePaid) ? new Date() : null,
      customerId: customer?.id, employeeId, assignmentVersion: employeeId ? 1 : 0,
      paymentMethod: method,
      paymentStatus: card ? "pending" : free || admin?.offlinePaid ? "paid" : "due",
      status: card || draft ? "awaiting_payment" : "confirmed",
      checkoutExpiresAt: card && !admin ? new Date(Date.now() + 45 * 60_000) : null,
      requestId: input.requestId, requestHash, windowId: window.id, serviceZip: input.zip,
      name: input.name, email: input.email, phone: input.phone, address: input.address, notes: input.notes,
      additionalContact: input.secondaryEmail || input.secondaryPhone || input.apartment ? {
        secondaryEmail: input.secondaryEmail, secondaryPhone: input.secondaryPhone, apartment: input.apartment,
      } : undefined,
      currency: config.currency, termsUrl: config.termsUrl, termsVersion: config.termsVersion, total, tax, transportFee, tip: input.tip, repeatMonths, lines, smsConsent: input.smsConsent,
      promoCodeId: promo?.id, promoCode: promo?.code, promoKind: promo?.kind, promoValue: promo?.value, discountAmount,
    }).returning();
    if (admin) await ensureBookingLink(tx, created);
    if (!card && !draft) {
      await queueCustomerConfirmation(tx, created);
      notifyCustomer = true;
      notifyContractor = await queueContractorAssignment(tx, created);
    }
    return created;
  });

  if (notifyCustomer || notifyContractor) dispatchBookingNotifications(booking.id, notifyContractor);
  if (admin) {
    const token = await getDb().transaction(async (tx) => {
      const [locked] = await tx.select().from(bookings).where(eq(bookings.id, booking.id)).for("update");
      return ensureBookingLink(tx, locked);
    });
    const origin = appOrigin()!;
    return { id: booking.id, status: booking.status, managementUrl: origin + "/manage-booking#" + token,
      ...(booking.paymentMethod === "card" && booking.status === "awaiting_payment" ? { paymentUrl: origin + "/pay-booking#" + token } : {}) };
  }
  if (booking.paymentMethod === "cash" || booking.total === 0) return { id: booking.id, status: booking.status };
  const payment = input.checkoutMode === "intent" ? await directPayment(booking) : await checkout(booking, input.checkoutMode ?? "hosted");
  const [current] = await getDb().select({ status: bookings.status }).from(bookings).where(eq(bookings.id, booking.id));
  if (!payment && current.status !== "confirmed") {
    throw new BookingError("This checkout is no longer available. Start a new booking.", 410);
  }
  return { id: booking.id, status: current.status, ...payment };
}

