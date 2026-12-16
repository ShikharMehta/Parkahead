import type { Metadata } from 'next';
import { CONTACT, LegalPage, OPERATOR } from '@/components/Legal';

export const metadata: Metadata = { title: 'Privacy policy · ParkAhead' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        ParkAhead lets you book a parking space ahead and drive in without a ticket. It is run by {OPERATOR} (“we”).
        This policy explains what we collect, why, and your choices. It is written for India&rsquo;s Digital Personal Data
        Protection Act, 2023.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Email address</strong>, to sign you in with a one-time code.</li>
        <li><strong>Vehicle number</strong>, so the car park&rsquo;s camera or scanner can let your car in and out.</li>
        <li><strong>Bookings</strong>: the site, zone, times, when your car entered and left, and amounts paid.</li>
        <li><strong>Payment references</strong> from Razorpay (order and payment ids). We never see or store your card, UPI or bank details; Razorpay handles them.</li>
        <li><strong>Gate records</strong>: the vehicle number read at a gate and whether it was let in.</li>
      </ul>
      <p>We do not collect your location, contacts or photos. Reminders are scheduled on your phone; we do not send them from our servers.</p>

      <h2>Why we use it</h2>
      <ul>
        <li>To hold your space, open the gate for your car, and bill parking, overstay and refunds.</li>
        <li>To show the car park operator its bookings, so it can run the site.</li>
        <li>To prevent misuse and keep records the law requires.</li>
      </ul>

      <h2>Who we share it with</h2>
      <ul>
        <li><strong>The car park operator</strong> (for example the mall) at the site you book: your vehicle number, booking times and amounts.</li>
        <li><strong>Razorpay</strong>, to take payments, pay the operator its share, and refund.</li>
        <li><strong>Our service providers</strong> who host the app and database (Supabase) and the website (Vercel), under contract.</li>
      </ul>
      <p>We do not sell your data or use it for advertising.</p>

      <h2>How long we keep it</h2>
      <p>
        Bookings and payment records are kept for as long as tax and accounting law requires (generally 8 years in India).
        Gate records not linked to a booking are deleted within 90 days. If you delete your account, we delete or anonymise
        the rest.
      </p>

      <h2 id="your-rights">Your rights</h2>
      <p>
        You can delete your account in the app (Settings → Delete my account). You can also ask to see, correct or delete your data, withdraw consent, or raise a complaint by writing to {CONTACT}.
        We reply within 30 days. If you are not satisfied, you can approach the Data Protection Board of India.
      </p>

      <h2>Security</h2>
      <p>Data is encrypted in transit. Access is limited by role: drivers see only their own bookings, and operators see only their own site.</p>

      <h2>Changes</h2>
      <p>We will update this page and the date above when this policy changes, and tell you in the app if the change is significant.</p>

      <p className="muted small">Contact: {CONTACT}</p>
    </LegalPage>
  );
}
