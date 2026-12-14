import Link from "next/link";
import Image from "next/image";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { getSettings, s } from "@/lib/settings";
import SiteFooter from "@/components/SiteFooter";

export const dynamic = "force-dynamic";

// Change this date only when the terms text changes
const LAST_UPDATED = "December 2026";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The terms for schools, parents and staff who use VerifyGate.",
  alternates: { canonical: "/terms" },
};

const h2 = "text-lg font-bold text-slate-900 mb-2";
const ul = "list-disc pl-5 space-y-1.5 mt-2";

export default async function TermsPage() {
  const settings = await getSettings();
  const email = s(settings, "email");
  const contact = email ? (
    <a href={`mailto:${email}`} className="text-blue-700 font-medium hover:text-blue-800">{email}</a>
  ) : (
    "us through the school office"
  );

  return (
    <div className="min-h-screen bg-white">
      <nav className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-100 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <Image src="/icon-192.png" alt="VerifyGate" width={32} height={32} className="rounded-lg" />
            <span className="font-bold text-xl text-slate-900">VerifyGate</span>
          </Link>
          <Link href="/" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
        </div>
      </nav>

      <section className="max-w-2xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-bold text-slate-900 mb-2">Terms of Service</h1>
        <p className="text-slate-400 text-sm mb-10">Last updated {LAST_UPDATED}</p>

        <div className="space-y-8 text-slate-600 leading-relaxed">
          <div>
            <h2 className={h2}>About these terms</h2>
            <p>
              VerifyGate is a product of BTS (Berndaakus Tech Solution). These terms apply to schools that subscribe to VerifyGate and to the parents and staff who use it. By using VerifyGate you agree to them. If you agree on behalf of a school, you confirm that you are allowed to do so.
            </p>
          </div>

          <div>
            <h2 className={h2}>What VerifyGate does</h2>
            <p>
              VerifyGate helps a school check who is collecting a child: it issues pickup codes and passes, shows guards who is authorised, asks parents for approval and keeps a record of pickups. It supports the school&apos;s own safety procedures and does not replace them. The school and its staff decide whether to release a child.
            </p>
          </div>

          <div>
            <h2 className={h2}>Accounts</h2>
            <ul className={ul}>
              <li>Keep your password, pickup codes and passes private. Anyone who holds a valid code or pass may be treated as authorised.</li>
              <li>Give accurate information and keep it up to date.</li>
              <li>Tell the school straight away if a code, pass or account has been shared or misused, and cancel the pass in the app if you can.</li>
            </ul>
          </div>

          <div>
            <h2 className={h2}>What schools are responsible for</h2>
            <ul className={ul}>
              <li>Adding only their own students, parents and staff, and having permission to share their details and photos with us.</li>
              <li>Checking identity at the gate and deciding what to do when something looks wrong.</li>
              <li>Removing accounts of staff, parents and children who have left.</li>
              <li>Having another way to manage pickups if the internet, power or the service is unavailable.</li>
            </ul>
          </div>

          <div>
            <h2 className={h2}>Acceptable use</h2>
            <p>
              You must not:
            </p>
            <ul className={ul}>
              <li>collect a child you are not authorised to collect, or help someone else to,</li>
              <li>use another person&apos;s account, code or pass without their permission,</li>
              <li>try to get into data that is not yours, or disrupt or test the security of the service without our written permission,</li>
              <li>copy or resell the service.</li>
            </ul>
          </div>

          <div>
            <h2 className={h2}>Fees and payment</h2>
            <ul className={ul}>
              <li>A new school&apos;s first month is free.</li>
              <li>After that, the school pays for 1 term, 2 terms or a full year at a time, at the price shown or agreed with the school. Parents do not pay for VerifyGate.</li>
              <li>Payments are processed by Paystack and do not renew automatically.</li>
              <li>If a school has not paid when its free month or paid period ends, we may suspend its access after telling it.</li>
              <li>If you believe you have been charged wrongly, contact us and we will put right any mistake.</li>
            </ul>
          </div>

          <div>
            <h2 className={h2}>Messages and availability</h2>
            <p>
              We work to keep VerifyGate running and to deliver notifications promptly, but we cannot promise that it will never be interrupted or that every message will arrive. SMS and push delivery depend on other providers, phone networks and your device.
            </p>
          </div>

          <div>
            <h2 className={h2}>Your data</h2>
            <p>
              Each school&apos;s records belong to that school. How we handle personal data is explained in our{" "}
              <Link href="/privacy" className="text-blue-700 font-medium hover:text-blue-800">Privacy Policy</Link>.
            </p>
          </div>

          <div>
            <h2 className={h2}>Ending or suspending use</h2>
            <p>
              A school can stop using VerifyGate at any time and ask us to delete its data. We may suspend an account that breaks these terms, puts children or other users at risk, or remains unpaid.
            </p>
          </div>

          <div>
            <h2 className={h2}>Our responsibility</h2>
            <p>
              We provide VerifyGate with reasonable care. As far as the law allows, we are not liable for loss caused by things outside our control, by inaccurate information entered by users, or by a shared code, pass or password, and we are not liable for indirect loss. Nothing in these terms limits any liability that cannot be limited by law.
            </p>
          </div>

          <div>
            <h2 className={h2}>Changes and governing law</h2>
            <p>
              If we change these terms in a way that matters, we will update the date at the top of this page and tell schools. The laws of Ghana apply to these terms.
            </p>
          </div>

          <div>
            <h2 className={h2}>Contact</h2>
            <p>
              Questions about these terms can be sent to {contact}.
            </p>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
