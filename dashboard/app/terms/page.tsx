import type { Metadata } from 'next';
import { CONTACT, LegalPage, OPERATOR } from '@/components/Legal';

export const metadata: Metadata = { title: 'Terms of use · ParkAhead' };

export default function Terms() {
  return (
    <LegalPage title="Terms of use">
      <p>These terms apply when you book parking with ParkAhead, run by {OPERATOR}. By booking, you agree to them.</p>

      <h2>Bookings</h2>
      <ul>
        <li>You can book a short time before you arrive. The app shows how far ahead each site allows.</li>
        <li>Your booking is confirmed only after payment succeeds.</li>
        <li>Your space is held for the time shown in the app after your arrival time. If you do not arrive by then, the booking ends, the space is released, and the fee is not refunded unless the site&rsquo;s rules say otherwise.</li>
        <li>Park in the zone shown on your ticket. The site&rsquo;s own rules and signs apply inside the car park.</li>
      </ul>

      <h2>Prices and payment</h2>
      <ul>
        <li>The price, including the booking fee, is shown before you pay. Each site sets its own parking prices.</li>
        <li>Payments are processed by Razorpay. If a payment reaches us after your booking has expired, we refund it in full.</li>
        <li>Staying beyond your booked time is charged at the site&rsquo;s rates. Some sites require this to be paid before the exit gate opens.</li>
      </ul>

      <h2>Entry and exit</h2>
      <p>
        The gate opens for the vehicle number you booked with, or for your QR code. Make sure the number is correct; a wrong
        number may mean the gate does not open. If a gate does not open, use the site&rsquo;s help point.
      </p>

      <h2>Responsibility</h2>
      <p>
        The car park is run by its operator, who is responsible for the premises and your vehicle while parked, as set out in
        its own terms. ParkAhead is responsible for the booking and payment service.
      </p>

      <h2>Help and complaints</h2>
      <p>Write to {CONTACT}. Disputes are governed by the laws of India.</p>
    </LegalPage>
  );
}
