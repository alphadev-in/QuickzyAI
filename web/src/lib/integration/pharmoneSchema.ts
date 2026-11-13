import { z } from 'zod';

// Payload from Pharmone. Field names follow the agreed example; confirm against Pharmone's real payload.
const Address = z.object({
  line1: z.string().min(3).max(200),
  city: z.string().min(2).max(60).default('London'),
  postcode: z.string().min(5).max(10),
});

export const PharmoneOrderSchema = z.object({
  sourceOrderId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'sourceOrderId may only contain letters, numbers, - and _'),
  pickup: z.object({
    locationId: z.string().min(1).max(64),
    name: z.string().min(2).max(120),
    address: Address,
    contactPhone: z.string().min(6).max(30),
  }),
  dropoff: z.object({
    customerName: z.string().min(2).max(120),
    address: Address,
    contactPhone: z.string().min(6).max(30),
  }),
  // Order and patient details are shown to Quickzy staff and the assigned driver only
  patientNotes: z.string().max(1000).optional(),
  parcel: z
    .object({
      weightKg: z.number().positive().max(30).default(1),
      contentsDescription: z.string().min(2).max(200).default('Pharmacy order'),
    })
    .optional(),
  deliveryRequirements: z
    .object({
      deliveryType: z.literal('PHARMACY_DELIVERY').default('PHARMACY_DELIVERY'),
      collectionReady: z.literal(true, { message: 'The order must be ready for collection' }),
    })
    .default({ deliveryType: 'PHARMACY_DELIVERY', collectionReady: true }),
});

export type PharmoneOrder = z.infer<typeof PharmoneOrderSchema>;
