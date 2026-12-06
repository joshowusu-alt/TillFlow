import Link from 'next/link';
import { Logo } from '@/components/Logo';
import './welcome-marketing.css';
import WelcomePricingPreview, { type WelcomePlanPreview } from '@/components/WelcomePricingPreview';
import { HeroCTAGroup } from '@/components/marketing/WelcomeCTA';
import RetailTill from '@/components/marketing/RetailTill';
import { ChristmasMessage } from '@/components/SeasonalBranding';
import { PLAN_MONTHLY_PRICES, ADDON_ONLINE_STOREFRONT_MONTHLY } from '@/lib/plan-pricing';
import { assertTillflowWhatsAppConfiguredForProduction } from '@/lib/marketing/whatsapp';

assertTillflowWhatsAppConfiguredForProduction();

const planPreview: WelcomePlanPreview[] = [
  {
    name: 'Starter',
    monthlyPrice: PLAN_MONTHLY_PRICES.STARTER,
    maturity: 'Getting organised',
    note: 'For getting your business under control — clean records from day one.',
    bullets: ['Sell and record every transaction', 'Products, customers and basic stock', 'Daily sales records'],
  },
  {
    name: 'Growth',
    monthlyPrice: PLAN_MONTHLY_PRICES.GROWTH,
    maturity: 'Owner visibility',
    note: 'For owners who want to see what is happening without standing at the counter all day.',
    featured: true,
    bullets: [
      'Know before you count — expected cash and closing confidence',
      'Margins, reorder support and Owner View',
      'Best when money visibility matters',
    ],
    addon: {
      name: 'Online ordering page',
      monthlyPrice: ADDON_ONLINE_STOREFRONT_MONTHLY,
      description:
        'Optional on Growth for pickup orders.',
    },
  },
  {
    name: 'Pro',
    monthlyPrice: PLAN_MONTHLY_PRICES.PRO,
    maturity: 'Complete business control',
    note: 'For larger businesses that need complete control across a multi-branch operation.',
    bullets: ['Multi-branch stock transfers', 'Audit log and cashflow forecast', 'Online ordering page included'],
  },
];

export default function WelcomePage() {
  return (
    <main className="retail">
      <a className="retail-skip" href="#day">Skip to the retail day</a>
      <ChristmasMessage className="retail-season" />
      <header><div className="retail-bar">
        <Link className="retail-brand" href="/welcome" aria-label="TillFlow home"><Logo variant="lockup" size={32} /></Link>
        <Link href="/login">Sign in</Link>
        <details><summary>Menu</summary><nav aria-label="Page sections">
          <a href="#day">The retail day</a><a href="#till">Interactive till</a><a href="#pricing">Pricing</a>
        </nav></details>
      </div></header>
      <section className="retail-hero"><div className="retail-inner retail-split">
        <div id="control"><p className="retail-label">For Ghanaian retail owners</p>
          <h1>Know before <em>you count.</em></h1>
          <p className="retail-lead">The queue has gone. The shutters are coming down. How much cash should be in the drawer?</p>
          <HeroCTAGroup className="mt-6" />
        </div>
        <div id="product-proof"><RetailTill /></div>
      </div></section>
      <section id="day" className="retail-inner retail-section">
        <p className="retail-label">An illustrative business day · Accra</p>
        <h2>From first sale to final count.</h2>
        <div id="stories" className="retail-grid">
          <article><small>08:00 · Open up</small><h3>Count the float.</h3><p>The cashier starts with small notes and coins for the first shoppers.</p></article>
          <article><small>13:15 · Lunch rush</small><h3>Follow each sale.</h3><p>A bag of rice goes out for cash. The next shopper pays by MoMo. Only the cash belongs in the drawer.</p></article>
          <article><small>19:00 · Close shift</small><h3>Check the difference.</h3><p>Count the notes, compare the total with expected cash and review a shortage before handing over.</p></article>
        </div>
        <aside><h3>Across the counter</h3><p>Grocers track fast-moving staples. Fashion shops follow sizes and colours. Hardware dealers keep sight of stock and customer credit.</p></aside>
      </section>
      <section id="pricing" className="retail-pricing"><div className="retail-inner retail-section">
        <p className="retail-label">Plans in Ghana cedis</p><h2>Choose your level of control.</h2>
        <WelcomePricingPreview plans={planPreview} />
      </div></section>
    </main>
  );
}
