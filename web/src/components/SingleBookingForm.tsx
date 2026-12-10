'use client';

import React, { useEffect, useState } from 'react';
import {
  BookingType,
  TimeSlotType,
  AddressItem,
  CustomerRecord,
  QuickzyOrder,
  ParcelPricingConfig,
  DEFAULT_PRICING_CONFIG,
  PaymentMethod,
  calculateDeliveryPrice,
  evaluateSameDayCutoff,
  isValidLondonPostcode,
  SAME_DAY_MAX_MILES,
  AGE_RESTRICTION_MIN_AGE,
  ageOnDate,
  validateParcelLimits,
} from '@/types/delivery';
import { createOrder, fetchPricingConfig } from '@/lib/orderService';
import { compressImageToDataUrl } from '@/lib/media';
import { fetchRouteMiles } from '@/lib/routeMiles';
import { getCurrentLocation, reverseLondonPostcode } from '@/lib/geo';
import { CheckoutPanel } from '@/components/CheckoutPanel';
import {
  Pill,
  Utensils,
  Package,
  Clock,
  ShieldAlert,
  MapPin,
  CheckCircle2,
  Plus,
  Trash2,
  Loader2,
  AlertTriangle,
  Users,
  ShoppingBasket,
  Check,
  ArrowLeft,
  Navigation,
} from 'lucide-react';

interface SingleBookingFormProps {
  userId: string;
  userEmail: string;
  displayName?: string;
  role: 'customer' | 'client' | 'admin' | 'driver';
  savedAddresses: AddressItem[];
  customers: CustomerRecord[];
  creditBalancePence: number;
  onOpenAddressBook: (mode: 'pickup' | 'dropoff') => void;
  onOrdersCreated: (orders: QuickzyOrder[]) => void;
  onCreditChanged: () => void;
  selectedPickupAddress?: AddressItem | null;
  selectedDropoffAddress?: AddressItem | null;
  /** Delivery stream locked to this user's profile (business clients). Admin can override. */
  profileDeliveryStream?: string | null;
  /** Pre-selected from a location page link (?stream=&to=) */
  initialStream?: BookingType | null;
  initialDropoffPostcode?: string;
  /** Switches to the Orders tab after payment */
  onTrackOrders?: () => void;
}

// One job in the basket. Miles and price are fixed when the job is added.
interface BasketItem {
  key: string;
  type: BookingType;
  pickupLine1: string;
  pickupPostcode: string;
  dropoffLine1: string;
  dropoffPostcode: string;
  timeSlot: TimeSlotType;
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  contentsDescription: string;
  isRestricted: boolean;
  restrictedCategory: string;
  ageRestricted: boolean;
  recipientDob?: string;
  parcelPhoto: string;
  estimatedMiles: number;
  durationMinutes: number | null;
  basePence: number;
  weightPence: number;
  distancePence: number;
  discountPence: number;
  totalPence: number;
}

const formatGbp = (pence: number) => `£${(pence / 100).toFixed(2)}`;

// Uber-style flow: 1 Route -> 2 Options -> 3 Pay & track
type BookingStep = 1 | 2 | 3;

export const SingleBookingForm: React.FC<SingleBookingFormProps> = ({
  userId,
  userEmail,
  displayName,
  role,
  savedAddresses,
  customers,
  creditBalancePence,
  onOpenAddressBook,
  onOrdersCreated,
  onCreditChanged,
  selectedPickupAddress,
  selectedDropoffAddress,
  profileDeliveryStream,
  initialStream,
  initialDropoffPostcode,
  onTrackOrders,
}) => {
  // Business clients are locked to their profile stream (set at signup).
  const isBusinessClient = role === 'client';
  const lockedStream: BookingType | null =
    isBusinessClient && profileDeliveryStream ? (profileDeliveryStream as BookingType) : null;

  const [bookingType, setBookingType] = useState<BookingType>(
    lockedStream || initialStream || (profileDeliveryStream as BookingType) || 'parcel'
  );

  useEffect(() => {
    if (lockedStream) setBookingType(lockedStream);
  }, [lockedStream]);

  // Current job fields
  const [pickupLine1, setPickupLine1] = useState(selectedPickupAddress?.line1 || 'Quickzy London Hub, 142 Upper St');
  const [pickupPostcode, setPickupPostcode] = useState(selectedPickupAddress?.postcode || 'N1 1QP');
  const [dropoffLine1, setDropoffLine1] = useState(
    initialDropoffPostcode ? '' : selectedDropoffAddress?.line1 || 'Flat 12, 10 Downing Street'
  );
  const [dropoffPostcode, setDropoffPostcode] = useState(
    initialDropoffPostcode || selectedDropoffAddress?.postcode || 'SW1A 2AA'
  );
  const [customerId, setCustomerId] = useState('');

  useEffect(() => {
    if (selectedPickupAddress) {
      setPickupLine1(selectedPickupAddress.line1);
      setPickupPostcode(selectedPickupAddress.postcode);
    }
  }, [selectedPickupAddress]);

  useEffect(() => {
    if (selectedDropoffAddress) {
      setDropoffLine1(selectedDropoffAddress.line1);
      setDropoffPostcode(selectedDropoffAddress.postcode);
    }
  }, [selectedDropoffAddress]);

  const [weightKg, setWeightKg] = useState(1.5);
  const [lengthCm, setLengthCm] = useState(25);
  const [widthCm, setWidthCm] = useState(20);
  const [heightCm, setHeightCm] = useState(15);
  const [contentsDescription, setContentsDescription] = useState('Urgent London Package');
  const [isRestricted, setIsRestricted] = useState(false);
  const [ageRestricted, setAgeRestricted] = useState(false);
  const [parcelPhoto, setParcelPhoto] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [recipientDob, setRecipientDob] = useState('');
  const [restrictedCategory, setRestrictedCategory] = useState('Medicines & Therapeutics');
  const [timeSlot, setTimeSlot] = useState<TimeSlotType>('same_day_asap');

  const [cutoffInfo, setCutoffInfo] = useState({
    isCutoffExceeded: false,
    effectiveDeliveryDate: 'Today',
    cutoffMessage: 'Eligible for Same-Day delivery today before 20:00.',
  });

  const [pricingConfig, setPricingConfig] = useState<ParcelPricingConfig>(DEFAULT_PRICING_CONFIG);

  // Basket & checkout state
  const [basket, setBasket] = useState<BasketItem[]>([]);
  const [isAddingJob, setIsAddingJob] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [paidOrders, setPaidOrders] = useState<QuickzyOrder[] | null>(null);
  const [isCreatingOrders, setIsCreatingOrders] = useState(false);

  // Step flow and live route lookup
  const [step, setStep] = useState<BookingStep>(1);
  const [routeInfo, setRouteInfo] = useState<{ miles: number; durationMinutes: number | null; source?: string } | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoMessage, setGeoMessage] = useState('');

  const pickupValid = isValidLondonPostcode(pickupPostcode);
  const dropoffValid = isValidLondonPostcode(dropoffPostcode);

  // Distance and drive time load automatically once both postcodes are valid (debounced while typing)
  useEffect(() => {
    setRouteInfo(null);
    setRouteError('');
    if (!pickupValid || !dropoffValid) {
      setRouteBusy(false);
      return;
    }
    let cancelled = false;
    setRouteBusy(true);
    const timer = setTimeout(async () => {
      try {
        const [route] = await fetchRouteMiles([
          { pickupPostcode: pickupPostcode.trim(), dropoffPostcode: dropoffPostcode.trim() },
        ]);
        if (cancelled) return;
        if (route?.miles == null) {
          setRouteError(route?.error || 'Could not calculate the route distance.');
        } else {
          setRouteInfo({ miles: route.miles, durationMinutes: route.durationMinutes ?? null, source: route.source });
        }
      } catch (err: any) {
        if (!cancelled) setRouteError(err?.message || 'Could not calculate the route distance.');
      } finally {
        if (!cancelled) setRouteBusy(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pickupPostcode, dropoffPostcode, pickupValid, dropoffValid]);


  useEffect(() => {
    setCutoffInfo(evaluateSameDayCutoff());
    fetchPricingConfig().then((cfg) => {
      if (cfg) setPricingConfig(cfg);
    });
  }, []);

  const selectedCustomer = customers.find((c) => c.id === customerId);

  const applyCustomerAddress = (addressId: string) => {
    const addr = selectedCustomer?.addresses.find((a) => a.id === addressId);
    if (addr) {
      setDropoffLine1(addr.line1);
      setDropoffPostcode(addr.postcode);
    }
  };

  const resetJobFields = () => {
    setDropoffLine1('');
    setDropoffPostcode('');
    setCustomerId('');
    setContentsDescription(bookingType === 'pharmacy' ? '' : 'Urgent London Package');
    setIsRestricted(false);
    setAgeRestricted(false);
    setParcelPhoto('');
    setRecipientDob('');
  };

  // Calculate road miles for this job, then price it on base + per-mile only
  const handleAddJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!isValidLondonPostcode(pickupPostcode)) {
      setErrorMessage(`Pickup postcode '${pickupPostcode}' is outside Greater London.`);
      return;
    }
    if (!isValidLondonPostcode(dropoffPostcode)) {
      setErrorMessage(`Dropoff postcode '${dropoffPostcode}' is outside Greater London.`);
      return;
    }

    setIsAddingJob(true);
    try {
      const [route] = await fetchRouteMiles([
        { pickupPostcode: pickupPostcode.trim(), dropoffPostcode: dropoffPostcode.trim() },
      ]);
      if (route?.miles == null) {
        setErrorMessage(route?.error || 'Could not calculate the route distance.');
        return;
      }

      if (timeSlot === 'same_day_asap' && route.miles > SAME_DAY_MAX_MILES) {
        setErrorMessage(
          `Instant same-day is only available within ${SAME_DAY_MAX_MILES} miles (this route is ${route.miles.toFixed(1)} mi). Choose the scheduled evening slot instead.`
        );
        return;
      }

      if (ageRestricted && (!recipientDob || !(ageOnDate(recipientDob) >= AGE_RESTRICTION_MIN_AGE))) {
        setErrorMessage(
          `Age-restricted items need the recipient's date of birth, and the recipient must be ${AGE_RESTRICTION_MIN_AGE} or over.`
        );
        return;
      }

      const parcelMeasure = { weightKg, lengthCm, widthCm, heightCm };
      const limitError = validateParcelLimits(bookingType, parcelMeasure, pricingConfig);
      if (limitError) {
        setErrorMessage(limitError);
        return;
      }
      if (bookingType !== 'pharmacy' && !parcelPhoto) {
        setErrorMessage('Add a photo of the parcel before adding this delivery.');
        return;
      }

      const quote = calculateDeliveryPrice(
        { type: bookingType, estimatedMiles: route.miles, weightKg },
        pricingConfig
      );

      setBasket((prev) => [
        ...prev,
        {
          key: `job_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          type: bookingType,
          pickupLine1,
          pickupPostcode: pickupPostcode.trim().toUpperCase(),
          dropoffLine1,
          dropoffPostcode: dropoffPostcode.trim().toUpperCase(),
          timeSlot,
          weightKg,
          lengthCm,
          widthCm,
          heightCm,
          contentsDescription,
          isRestricted,
          restrictedCategory,
          ageRestricted,
          recipientDob: ageRestricted ? recipientDob : undefined,
          parcelPhoto,
          estimatedMiles: quote.estimatedMiles,
          durationMinutes: route.durationMinutes ?? null,
          basePence: quote.baseFeePence,
          weightPence: quote.weightFeePence,
          distancePence: quote.distanceFeePence,
          discountPence: quote.discountPence,
          totalPence: quote.totalPence,
        },
      ]);
      resetJobFields();
      setStep(3);
    } catch (err: any) {
      setErrorMessage(err.message || 'Could not add this job.');
    } finally {
      setIsAddingJob(false);
    }
  };

  const removeJob = (key: string) => setBasket((prev) => prev.filter((j) => j.key !== key));

  // Confetti on successful payment. Loaded on demand to keep the booking bundle small.
  const celebrate = async () => {
    const { default: confetti } = await import('canvas-confetti');
    confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 }, colors: ['#10b981', '#22d3ee', '#fbbf24', '#ffffff'] });
  };

  const basketTotalPence = basket.reduce((sum, j) => sum + j.totalPence, 0);

  // Runs after the payment has succeeded (card or credit). Creates one order per basket job.
  const handlePaid = async (payment: { method: PaymentMethod; reference: string }) => {
    setIsCreatingOrders(true);
    setErrorMessage('');
    try {
      const created: QuickzyOrder[] = [];
      for (const job of basket) {
        const order = await createOrder(
          userId,
          userEmail,
          role,
          {
            type: job.type,
            pickupAddress: { line1: job.pickupLine1, postcode: job.pickupPostcode, city: 'London' },
            dropoffAddress: { line1: job.dropoffLine1, postcode: job.dropoffPostcode, city: 'London' },
            timeSlot: job.timeSlot,
            estimatedMiles: job.estimatedMiles,
            parcel: {
              weightKg: job.weightKg,
              lengthCm: job.lengthCm,
              widthCm: job.widthCm,
              heightCm: job.heightCm,
              contentsDescription: job.contentsDescription,
              isRestricted: job.isRestricted,
              restrictedCategory: job.isRestricted ? job.restrictedCategory : undefined,
              ageRestricted: job.ageRestricted,
              recipientDob: job.ageRestricted ? job.recipientDob : undefined,
            },
          },
          pricingConfig,
          displayName,
          payment,
          undefined,
          { parcelPhoto: job.parcelPhoto }
        );
        created.push(order);
      }

      setPaidOrders(created);
      celebrate();
      setBasket([]);
      setCheckoutOpen(false);
      onOrdersCreated(created);
      onCreditChanged();
    } catch (err: any) {
      setErrorMessage(err.message || 'Payment received but orders could not be created. Contact support with your payment reference.');
    } finally {
      setIsCreatingOrders(false);
    }
  };

  // Step 1 -> 2: both postcodes valid and a route measured
  const handleContinueToOptions = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    if (!pickupValid || !dropoffValid) {
      setErrorMessage('Enter a valid Greater London pickup and drop-off postcode to continue.');
      return;
    }
    if (!routeInfo) {
      setErrorMessage(routeError || 'Wait for the route to calculate before continuing.');
      return;
    }
    setStep(2);
  };

  // Fills the pickup from the device position (London only), using the same postcode validation as typed input
  const useMyLocation = async () => {
    setGeoBusy(true);
    setGeoMessage('');
    try {
      const fix = await getCurrentLocation();
      const found = await reverseLondonPostcode(fix);
      if (!found) {
        setGeoMessage('No London postcode found for your location. Type your pickup postcode instead.');
        return;
      }
      setPickupPostcode(found.postcode);
      if (found.line1) setPickupLine1(found.line1);
      setGeoMessage(`Pickup set to ${found.postcode}. Check the street address is right.`);
    } catch (err) {
      setGeoMessage(err instanceof Error ? err.message : 'Could not find your location.');
    } finally {
      setGeoBusy(false);
    }
  };

  // Step 3 -> 2: pull the last job back into the form so it can be corrected before paying
  const editLastDelivery = () => {
    const job = basket[basket.length - 1];
    setCheckoutOpen(false);
    setErrorMessage('');
    if (job) {
      setBasket((prev) => prev.slice(0, -1));
      setBookingType(job.type);
      setPickupLine1(job.pickupLine1);
      setPickupPostcode(job.pickupPostcode);
      setDropoffLine1(job.dropoffLine1);
      setDropoffPostcode(job.dropoffPostcode);
      setTimeSlot(job.timeSlot);
      setWeightKg(job.weightKg);
      setLengthCm(job.lengthCm);
      setWidthCm(job.widthCm);
      setHeightCm(job.heightCm);
      setContentsDescription(job.contentsDescription);
      setIsRestricted(job.isRestricted);
      setRestrictedCategory(job.restrictedCategory);
      setAgeRestricted(job.ageRestricted);
      setRecipientDob(job.recipientDob || '');
      setParcelPhoto(job.parcelPhoto);
    }
    setStep(2);
  };

  // ---- Success: payment received, driver on the way ----
  if (paidOrders) {
    return (
      <div className="bg-neutral-900 border border-emerald-500/40 rounded-2xl p-8 text-center max-w-xl mx-auto shadow-2xl animate-scale-in">
        <div className="w-16 h-16 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto mb-4 animate-pop">
          <CheckCircle2 className="w-10 h-10" />
        </div>
        <span className="text-xs uppercase tracking-wider font-extrabold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-full">
          Payment Received
        </span>
        <h3 className="text-xl font-black text-white mt-3">
          Your order{paidOrders.length > 1 ? 's are' : ' is'} ready
        </h3>
        <p className="text-sm text-neutral-300 mt-2">
          Our driver will take {paidOrders.length > 1 ? 'your deliveries' : 'your delivery'} and deliver soon.
        </p>

        <div className="bg-neutral-950 rounded-xl p-4 my-6 text-left border border-neutral-800 space-y-2 text-xs">
          {paidOrders.map((o) => (
            <div key={o.id} className="flex justify-between gap-3">
              <span className="font-mono text-neutral-300">#{o.id}</span>
              <span className="text-neutral-400 truncate">
                {o.dropoffAddress.postcode} · {o.estimatedMiles?.toFixed(1)} mi
              </span>
              <span className="font-bold text-emerald-400">£{o.priceGbp.toFixed(2)}</span>
            </div>
          ))}
        </div>

        <button
          onClick={() => {
            setPaidOrders(null);
            setStep(1);
          }}
          className="w-full py-2.5 rounded-xl bg-emerald-500 text-neutral-950 font-bold text-xs hover:bg-emerald-400 transition"
        >
          Book Another Delivery
        </button>
        {onTrackOrders && (
          <button
            type="button"
            onClick={onTrackOrders}
            className="mt-2 w-full py-2.5 rounded-xl border border-neutral-700 hover:border-neutral-500 text-white font-bold text-xs"
          >
            Track my order
          </button>
        )}
      </div>
    );
  }

  const cutoffBanner = cutoffInfo.isCutoffExceeded;

  return (
    <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 lg:p-8 shadow-2xl max-w-4xl mx-auto space-y-6 animate-fade-in-up">
      {/* Header */}
      <div className="flex items-center justify-between pb-6 border-b border-neutral-800">
        <div>
          <h2 className="text-xl lg:text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <span>Instant London Booking</span>
            <span className="text-[10px] font-extrabold bg-emerald-500/20 text-emerald-400 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
              SAME-DAY
            </span>
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            Add one or more deliveries to your basket, then pay once. Priced by road miles.
          </p>
        </div>

        <div
          className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2 ${
            cutoffBanner
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <div className="text-[11px] leading-tight text-right hidden sm:block">
            <p className="font-bold">{cutoffBanner ? 'Cutoff Exceeded' : 'Active Same-Day'}</p>
            <p className="text-[10px] opacity-80">14:00 GMT Cutoff</p>
          </div>
        </div>
      </div>

      {/* Step indicator */}
      <ol aria-label="Booking steps" className="flex items-center gap-2">
        {([{ n: 1, label: 'Route' }, { n: 2, label: 'Options' }, { n: 3, label: 'Pay & track' }] as const).map((s, i, all) => {
          const done = step > s.n;
          const active = step === s.n;
          return (
            <React.Fragment key={s.n}>
              <li className="shrink-0">
                <button
                  type="button"
                  disabled={!done}
                  onClick={() => setStep(s.n)}
                  aria-current={active ? 'step' : undefined}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition disabled:cursor-default ${
                    active
                      ? 'bg-emerald-500 text-neutral-950 border-emerald-500'
                      : done
                        ? 'border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10'
                        : 'border-neutral-800 text-neutral-500'
                  }`}
                >
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${active ? 'bg-neutral-950 text-emerald-400' : done ? 'bg-emerald-500/20' : 'bg-neutral-800'}`}>
                    {done ? <Check className="w-3 h-3" /> : s.n}
                  </span>
                  <span>{s.label}</span>
                </button>
              </li>
              {i < all.length - 1 && <li aria-hidden="true" className="flex-1 h-px bg-neutral-800" />}
            </React.Fragment>
          );
        })}
      </ol>

      {cutoffBanner && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{cutoffInfo.cutoffMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={step === 1 ? handleContinueToOptions : handleAddJob} className="space-y-6">
        {step === 1 && (
          <div className="space-y-6">
      {/* 1. Stream */}
      <div>
        <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider mb-2 block">
          1. Select Delivery Stream
          {lockedStream && (
            <span className="ml-2 text-amber-400 font-normal text-[11px] normal-case tracking-normal">
              Locked to your business profile ({lockedStream}) — contact admin to change
            </span>
          )}
        </label>
        <div className={`grid ${lockedStream ? 'grid-cols-1 max-w-sm' : 'grid-cols-3'} gap-3`}>
          {(!lockedStream || lockedStream === 'pharmacy') && (
            <StreamButton active={bookingType === 'pharmacy'} onClick={() => setBookingType('pharmacy')} icon={<Pill className="w-5 h-5" />} tone="emerald" title="Pharmacy" sub="Prescriptions & Medical" />
          )}
          {(!lockedStream || lockedStream === 'food') && (
            <StreamButton active={bookingType === 'food'} onClick={() => setBookingType('food')} icon={<Utensils className="w-5 h-5" />} tone="orange" title="Food & Groceries" sub="Hot, Chilled, or Fresh" />
          )}
          {(!lockedStream || lockedStream === 'parcel') && (
            <StreamButton active={bookingType === 'parcel'} onClick={() => setBookingType('parcel')} icon={<Package className="w-5 h-5" />} tone="cyan" title="Parcel & Freight" sub="B2B / B2C Rapid Transit" />
          )}
        </div>
      </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Pickup */}
          <div className="bg-neutral-950/80 border border-neutral-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" /> Pickup Address (London)
              </span>
              <button type="button" onClick={() => onOpenAddressBook('pickup')} className="text-[11px] font-semibold text-neutral-400 hover:text-emerald-400 underline">
                Address Book
              </button>
            </div>
            <button
              type="button"
              onClick={useMyLocation}
              disabled={geoBusy}
              className="mb-2 w-full flex items-center justify-center gap-2 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-xs font-bold disabled:opacity-50"
            >
              {geoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
              <span>{geoBusy ? 'Finding you...' : 'Use my current location'}</span>
            </button>
            {geoMessage && <p className="text-[11px] text-neutral-400 mb-2">{geoMessage}</p>}
            <input type="text" required value={pickupLine1} onChange={(e) => setPickupLine1(e.target.value)} placeholder="Street Address Line 1" className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white mb-2 focus:outline-none focus:border-emerald-500" />
            <input type="text" required value={pickupPostcode} onChange={(e) => setPickupPostcode(e.target.value.toUpperCase())} placeholder="Postcode (e.g. N1 1QP)" className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white font-mono uppercase focus:outline-none focus:border-emerald-500" />
          </div>

          {/* Dropoff */}
          <div className="bg-neutral-950/80 border border-neutral-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-cyan-400 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" /> Drop-off Address (London)
              </span>
              <button type="button" onClick={() => onOpenAddressBook('dropoff')} className="text-[11px] font-semibold text-neutral-400 hover:text-cyan-400 underline">
                Address Book
              </button>
            </div>

            {customers.length > 0 && (
              <div className="grid grid-cols-2 gap-2 mb-2">
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="bg-neutral-900 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="">Customer…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select
                  disabled={!selectedCustomer}
                  defaultValue=""
                  onChange={(e) => applyCustomerAddress(e.target.value)}
                  className="bg-neutral-900 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-white disabled:opacity-40 focus:outline-none focus:border-cyan-500"
                >
                  <option value="">Select address…</option>
                  {selectedCustomer?.addresses.map((a) => (
                    <option key={a.id} value={a.id}>{a.label || 'Address'} · {a.postcode}</option>
                  ))}
                </select>
              </div>
            )}

            <input type="text" required value={dropoffLine1} onChange={(e) => setDropoffLine1(e.target.value)} placeholder="Street Address Line 1" className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white mb-2 focus:outline-none focus:border-cyan-500" />
            <input type="text" required value={dropoffPostcode} onChange={(e) => setDropoffPostcode(e.target.value.toUpperCase())} placeholder="Postcode (e.g. SW1A 2AA)" className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white font-mono uppercase focus:outline-none focus:border-cyan-500" />
          </div>
        </div>

            <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-neutral-950 border border-neutral-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                  <Navigation className="w-4 h-4" />
                </div>
                {routeBusy ? (
                  <p className="text-xs text-neutral-300 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Calculating distance and drive time...</p>
                ) : routeInfo ? (
                  <p className="text-xs text-white">
                    <span className="font-black">{routeInfo.miles.toFixed(1)} mi</span>
                    <span className="text-neutral-400">
                      {' '}· {routeInfo.durationMinutes != null ? `~${routeInfo.durationMinutes} min drive` : 'drive time at dispatch'}
                      {routeInfo.source === 'estimate' && ' · estimate'}
                    </span>
                  </p>
                ) : (
                  <p className="text-xs text-neutral-400">Enter a pickup and drop-off postcode to see distance and drive time.</p>
                )}
              </div>
              {routeError && <span className="text-[11px] text-red-400 text-right">{routeError}</span>}
            </div>
            {routeInfo && timeSlot === 'same_day_asap' && routeInfo.miles > SAME_DAY_MAX_MILES && (
              <p className="text-[11px] text-amber-400">
                This route is over {SAME_DAY_MAX_MILES} miles, so instant same-day is not available. You can pick the evening slot on the next step.
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={routeBusy || !routeInfo}
                className="py-2.5 px-6 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-neutral-950 font-black text-xs flex items-center gap-2 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Continue to options
              </button>
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-6">
        {/* 3. Parcel details (weight & dimensions are information only, not charged) */}
        {bookingType !== 'pharmacy' ? (
          <div className="bg-neutral-950/60 border border-neutral-800 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-neutral-300 uppercase tracking-wider">Parcel weight &amp; dimensions</h4>
              <span className="text-[10px] text-neutral-500">
                Max {pricingConfig[bookingType].maxWeightKg}kg · {pricingConfig[bookingType].maxLengthCm} × {pricingConfig[bookingType].maxWidthCm} × {pricingConfig[bookingType].maxHeightCm} cm
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <NumberField label="Weight (kg)" value={weightKg} step="0.1" min="0.1" max={String(pricingConfig[bookingType].maxWeightKg)} onChange={(v) => setWeightKg(v || 0.1)} />
              <NumberField label="Length (cm)" value={lengthCm} min="5" onChange={(v) => setLengthCm(v || 5)} />
              <NumberField label="Width (cm)" value={widthCm} min="5" onChange={(v) => setWidthCm(v || 5)} />
              <NumberField label="Height (cm)" value={heightCm} min="5" onChange={(v) => setHeightCm(v || 5)} />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] text-neutral-400 block">Photo of the parcel *</label>
              <div className="flex items-center gap-3">
                {parcelPhoto && <img src={parcelPhoto} alt="Parcel preview" className="w-16 h-16 rounded-lg object-cover border border-neutral-700" />}
                <label className="cursor-pointer px-3 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs font-bold text-neutral-200">
                  {photoBusy ? 'Processing...' : parcelPhoto ? 'Replace photo' : 'Take or choose photo'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setPhotoBusy(true);
                      try {
                        setParcelPhoto(await compressImageToDataUrl(file, 1024, 0.7));
                      } catch (err: any) {
                        setErrorMessage(err?.message || 'Could not read that photo');
                      } finally {
                        setPhotoBusy(false);
                      }
                    }}
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-neutral-400 block mb-1">Contents Description *</label>
              <input type="text" required value={contentsDescription} onChange={(e) => setContentsDescription(e.target.value)} placeholder="e.g. Diagnostic kit, artisan bread loaves, or confidential contracts" className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500" />
            </div>

            <RestrictedToggle checked={isRestricted} onChange={setIsRestricted} label="Parcel contains regulated or restricted items (Medicines, Lithium Batteries, Fragile Glass)" category={restrictedCategory} onCategory={setRestrictedCategory} />

            <div className="pt-2 border-t border-neutral-800/80 space-y-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={ageRestricted} onChange={(e) => setAgeRestricted(e.target.checked)} className="rounded bg-neutral-900 border-neutral-700 text-emerald-500 focus:ring-0 w-4 h-4" />
                <span className="text-xs font-semibold text-neutral-200">Age-restricted item (alcohol, tobacco or similar)</span>
              </label>
              {ageRestricted && (
                <div className="pl-6 space-y-1">
                  <label className="text-[11px] text-neutral-400 block">Recipient date of birth *</label>
                  <input
                    type="date"
                    required
                    max={new Date().toISOString().slice(0, 10)}
                    value={recipientDob}
                    onChange={(e) => setRecipientDob(e.target.value)}
                    className="w-full sm:w-1/2 bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-neutral-500">
                    The driver checks the recipient is {AGE_RESTRICTION_MIN_AGE} or over and that the date of birth matches at handover.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Pill className="w-4 h-4 text-emerald-400" />
              <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider">Pharmacy delivery details</h4>
            </div>
            <p className="text-[11px] text-neutral-400">
              Pharmacy parcels are handled under chain-of-custody protocol. Priced per mile only.
            </p>
            <div>
              <label className="text-[11px] text-neutral-400 block mb-1">Prescription / Contents Description *</label>
              <input type="text" required value={contentsDescription} onChange={(e) => setContentsDescription(e.target.value)} placeholder="e.g. Prescription bag for patient John Smith, NHS ref 12345" className="w-full bg-neutral-900 border border-emerald-500/30 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500" />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isRestricted} onChange={(e) => setIsRestricted(e.target.checked)} className="rounded bg-neutral-900 border-neutral-700 text-emerald-500 focus:ring-0 w-4 h-4" />
              <span className="text-xs font-semibold text-neutral-200">Contains controlled substances or requires cold-chain</span>
            </label>
          </div>
        )}

            {/* Dispatch speed + navigation */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-xl bg-gradient-to-r from-neutral-950 via-neutral-900 to-neutral-950 border border-neutral-800">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto min-w-0">
                <span className="text-xs text-neutral-400">Dispatch Speed:</span>
                <select value={timeSlot} onChange={(e) => setTimeSlot(e.target.value as TimeSlotType)} className="w-full sm:w-auto max-w-full bg-neutral-800 border border-neutral-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none">
                  <option value="same_day_asap">Instant Same-Day ASAP (Within 15 miles)</option>
                  <option value="scheduled">Scheduled Evening Slot (18:00 - 21:00)</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setStep(1)} className="py-2.5 px-4 rounded-xl border border-neutral-700 text-neutral-200 hover:text-white font-bold text-xs flex items-center gap-2">
                  <ArrowLeft className="w-4 h-4" /> Back
                </button>
                <button
                  type="submit"
                  disabled={isAddingJob}
                  className="py-2.5 px-5 rounded-xl border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-black text-xs flex items-center justify-center gap-2 transition disabled:opacity-50"
                >
                  {isAddingJob ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>{isAddingJob ? 'Checking route...' : 'Add to basket'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </form>

      {step === 3 && (
        <div className="space-y-6">
          {basket.length === 0 ? (
            <div className="p-6 rounded-xl bg-neutral-950 border border-neutral-800 text-center space-y-3">
              <p className="text-sm text-neutral-300">Your basket is empty.</p>
              <button type="button" onClick={() => setStep(1)} className="py-2 px-4 rounded-xl bg-emerald-500 text-neutral-950 font-black text-xs">Start a delivery</button>
            </div>
          ) : (
            <>
      {basket.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <ShoppingBasket className="w-4 h-4 text-emerald-400" /> Basket ({basket.length})
          </h4>
          <div className="space-y-2 stagger">
            {basket.map((job, i) => (
              <div key={job.key} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-neutral-950/60 border border-neutral-800 text-xs hover-lift">
                <div className="min-w-0">
                  <p className="font-bold text-white truncate">
                    {i + 1}. {job.pickupPostcode} → {job.dropoffPostcode}
                  </p>
                  <p className="text-neutral-400 truncate">
                    {job.type.toUpperCase()} · {job.estimatedMiles.toFixed(2)} mi
                    {job.durationMinutes != null && ` · ~${job.durationMinutes} min drive`} · Base {formatGbp(job.basePence)} + Weight {formatGbp(job.weightPence)} + Distance {formatGbp(job.distancePence)}
                    {job.discountPence > 0 && <span className="text-emerald-400"> · Volume discount −{formatGbp(job.discountPence)}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-black text-emerald-400">{formatGbp(job.totalPence)}</span>
                  <button type="button" onClick={() => removeJob(job.key)} className="text-neutral-500 hover:text-red-400" aria-label="Remove delivery">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-neutral-800">
            <span className="text-xs text-neutral-400">Basket total</span>
            <span className="text-2xl font-black text-emerald-400">{formatGbp(basketTotalPence)}</span>
          </div>

          {!checkoutOpen ? (
            <button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              disabled={isCreatingOrders}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-neutral-950 font-black text-sm transition shadow-lg shadow-emerald-500/20"
            >
              Confirm &amp; Pay {formatGbp(basketTotalPence)}
            </button>
          ) : (
            <div className="space-y-3">
              {isCreatingOrders ? (
                <div className="flex items-center justify-center gap-2 text-xs text-neutral-300 py-3">
                  <Loader2 className="w-4 h-4 animate-spin" /> Payment received. Creating your orders...
                </div>
              ) : (
                <CheckoutPanel
                  amountPence={basketTotalPence}
                  description={`Quickzy London delivery x${basket.length}`}
                  customerEmail={userEmail}
                  purpose="order"
                  allowCredit
                  creditBalancePence={creditBalancePence}
                  onPaid={handlePaid}
                />
              )}
              {!isCreatingOrders && (
                <button type="button" onClick={() => setCheckoutOpen(false)} className="text-[11px] text-neutral-400 hover:text-white underline">
                  Back to basket
                </button>
              )}
            </div>
          )}
        </div>
      )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button type="button" onClick={editLastDelivery} disabled={checkoutOpen || isCreatingOrders} className="text-[11px] font-bold text-neutral-300 hover:text-white underline disabled:opacity-40 flex items-center gap-1.5">
                  <ArrowLeft className="w-3.5 h-3.5" /> Edit last delivery
                </button>
                <button type="button" onClick={() => setStep(1)} disabled={isCreatingOrders} className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 underline disabled:opacity-40">
                  + Add another delivery
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {customers.length === 0 && (
        <p className="text-[11px] text-neutral-500 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" /> Add customers in the Customers tab to pick drop-off addresses faster.
        </p>
      )}
    </div>
  );
};

const StreamButton: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  tone: 'emerald' | 'orange' | 'cyan';
  title: string;
  sub: string;
}> = ({ active, onClick, icon, tone, title, sub }) => {
  const toneClasses = {
    emerald: 'bg-emerald-500/20 text-emerald-400',
    orange: 'bg-orange-500/20 text-orange-400',
    cyan: 'bg-cyan-500/20 text-cyan-400',
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`p-3.5 rounded-xl border text-left transition flex items-center gap-3 ${
        active
          ? 'bg-emerald-500/15 border-emerald-500 text-white shadow-lg shadow-emerald-500/10'
          : 'bg-neutral-950/60 border-neutral-800 text-neutral-400 hover:text-white'
      }`}
    >
      <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${toneClasses}`}>{icon}</div>
      <div>
        <p className="text-xs font-bold">{title}</p>
        <p className="text-[10px] opacity-70">{sub}</p>
      </div>
    </button>
  );
};

const NumberField: React.FC<{
  label: string;
  value: number;
  step?: string;
  min: string;
  max?: string;
  onChange: (v: number) => void;
}> = ({ label, value, step, min, max, onChange }) => (
  <div>
    <label className="text-[11px] text-neutral-400 block mb-1">{label}</label>
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      className="w-full bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
    />
  </div>
);

const RestrictedToggle: React.FC<{
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  category: string;
  onCategory: (v: string) => void;
}> = ({ checked, onChange, label, category, onCategory }) => (
  <div className="pt-2 border-t border-neutral-800/80">
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="rounded bg-neutral-900 border-neutral-700 text-emerald-500 focus:ring-0 w-4 h-4" />
      <span className="text-xs font-semibold text-neutral-200">{label}</span>
    </label>
    {checked && (
      <div className="mt-3 pl-6">
        <label className="text-[11px] text-neutral-400 block mb-1">Regulated Category</label>
        <select value={category} onChange={(e) => onCategory(e.target.value)} className="w-full sm:w-1/2 bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500">
          <option value="Medicines & Therapeutics">Medicines &amp; Prescription Therapeutics</option>
          <option value="Lithium Ion Batteries">Lithium Ion Batteries / Electronics</option>
          <option value="Clinical Samples">Clinical Diagnostic Samples</option>
          <option value="High-Value Fragile">High-Value Fine Fragile</option>
        </select>
      </div>
    )}
  </div>
);
