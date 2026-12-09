import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  FileSearch,
  Users,
  MessageSquare,
  MapPin,
} from "lucide-react";
import { Brand } from "@/components/brand";
export function MethodologyContent({ concierge }: { concierge: boolean }) {
  // Inside the concierge frame the page already has a <main> landmark.
  const Main = concierge ? "div" : "main";
  return (
    <div className="method-page">
      {!concierge && (
        <header className="landing-nav">
          <Brand />
          <Link className="button button-outline" href="/dashboard?demo=1">
            Explore care <ArrowRight size={16} />
          </Link>
        </header>
      )}
      <Main className="method-content">
        <Link href="/" className="text-link">
          <ArrowLeft size={16} /> Harbor home
        </Link>
        <span className="eyebrow">OUR RESEARCH STANDARDS</span>
        <h1>
          Good care deserves <br />
          <em>more than a star average.</em>
        </h1>
        <p className="method-intro">
          A public record can tell you something useful. It cannot tell you
          everything. Harbor makes that distinction visible, so you can ask
          better questions before making a decision.
        </p>
        <div className="method-principles">
          <article>
            <ShieldCheck />
            <h2>Start with official records</h2>
            <p>
              For Medicare- and Medicaid-certified nursing homes, we use CMS
              Care Compare data: published ratings, inspections, staffing,
              turnover and penalties. State records vary by market and care
              setting. Massachusetts assisted-living records identify certified
              residences in that state, not New Jersey facilities. Check each
              provider’s linked sources and dates. Assisted living does not have
              a CMS nursing-home rating.
            </p>
          </article>
          <article>
            <FileSearch />
            <h2>Show the evidence behind each claim</h2>
            <p>
              Each provider has source links, a data date where published, and
              the date we retrieved the record. A source link means there is a
              record to inspect. It does not mean Harbor has visited the
              facility, spoken to references or completed an independent vetting
              process.
            </p>
          </article>
          <article>
            <Users />
            <h2>Separate care quality from convenience</h2>
            <p>
              Results start with distance, not a proprietary quality score. You
              can sort nursing homes by their published CMS overall rating, with
              closer locations breaking ties. Missing ratings appear last. An
              assisted-living residence and a home-care agency are never scored
              against a nursing home.
            </p>
          </article>
          <article>
            <MessageSquare />
            <h2>Keep lived experience in context</h2>
            <p>
              Public location reviews and discussions are attributed to their
              sources, with known reviewer relationships and dates. Selected
              accounts provide context, not a representative survey of
              residents. Matched home-health agencies also include CMS patient
              surveys, which remain separate from public review ratings and
              clinical measures. Independent references and visits still need to
              be completed.
            </p>
          </article>
          <article>
            <MapPin />
            <h2>Be precise about location</h2>
            <p>
              Search measures straight-line miles from an approximate ZIP
              location, using Census and GeoNames coordinates. It is not driving
              time. A home-care office within the radius does not guarantee that
              the agency serves your address or has staff available.
            </p>
          </article>
        </div>
        <section className="method-callout" id="experience">
          <h2>Experience ratings need context</h2>
          <p>
            The consumer experience index is a provisional summary of consumer
            sentiment, not a clinical-quality or safety rating. It does not
            establish that reviewers are verified residents.
          </p>
          <p>
            The original platform averages and review counts remain visible,
            with source links, dates and known scope limitations. Counts may
            overlap across sites and do not represent unique people.
          </p>
          <p>
            Evidence can be limited, incomplete or conflicting. An unrated
            location is not a poorly rated location. A rating from one source is
            not independent confirmation of the quality of care.
          </p>
          <p>
            A recent page check does not establish that its underlying reviews
            are recent. Tour, employee, brand-level and care-unit accounts can
            describe different populations. Check the scope shown for each
            source.
          </p>
          <p>
            Platforms choose which reviews they display. Selected resident and
            family accounts cannot tell you how common an experience is. Read
            favorable and critical accounts alongside the original ratings.
          </p>
          <p>
            Missing or ambiguous evidence leaves a location unrated. Official
            inspection findings, abuse flags, staffing and other regulatory
            evidence remain visible separately. Favorable reviews do not cancel
            those findings.
          </p>
        </section>
        <section className="method-callout" id="family-accounts">
          <h2>Resident and family accounts</h2>
          <p>
            Harbor links selected resident and family accounts about the
            specific location. These accounts are qualitative context, not a
            rating or a representative survey.
          </p>
          <p>
            Search coverage and editorial choices affect which accounts you see.
            These accounts cannot tell you how common an experience is or
            establish the quality of care. A comment about a campus such as
            NewBridge applies only to that campus entry. Its separately licensed
            nursing and assisted-living units have their own records.
          </p>
        </section>
        <section className="method-callout">
          <h2>Offers, prices and openings have different meanings</h2>
          <p>
            Provider pages describe amenities, activities and rooms; they do not
            prove that every service is included in a particular contract. We
            distinguish monthly charges, entrance fees, cooperative shares,
            deposits, care fees and daily or hourly rates. Future-effective and
            conflicting prices stay labeled; a regional estimate is never
            presented as a location’s quote.
          </p>
          <p>
            A provider’s public opening claim is a lead to confirm, with its
            source and check date. A floor plan, contact form or published
            capacity is not an opening. Historical resident averages and
            capacity-minus-occupancy figures cannot establish current
            availability. Waitlists and priority programs need their own timing
            and deposit questions.
          </p>
        </section>
        <section className="method-callout">
          <h2>What still needs a person</h2>
          <p>
            Current availability, total costs, staffing on the actual shift, the
            ability to meet specific care needs, recent complaints and the
            parent’s preferences all need follow-up. For private staff,
            identity, professional license where applicable, references,
            background checks, insurance and employment arrangements require
            separate checks. A sourcing route is not a vetted candidate.
          </p>
        </section>
        <section className="method-sources">
          <h2>The source library</h2>
          <a
            href="https://data.cms.gov/provider-data/topics/nursing-homes"
            target="_blank"
            rel="noreferrer"
          >
            CMS nursing-home provider data <ArrowRight size={17} />
          </a>
          <a
            href="https://www.mass.gov/assisted-living-residences"
            target="_blank"
            rel="noreferrer"
          >
            Massachusetts assisted-living information <ArrowRight size={17} />
          </a>
          <a
            href="https://data.cms.gov/provider-data/topics/home-health-services"
            target="_blank"
            rel="noreferrer"
          >
            CMS home-health provider data <ArrowRight size={17} />
          </a>
          <a
            href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html"
            target="_blank"
            rel="noreferrer"
          >
            US Census Gazetteer files <ArrowRight size={17} />
          </a>
          <a
            href="https://download.geonames.org/export/zip/"
            target="_blank"
            rel="noreferrer"
          >
            GeoNames postal coordinates · CC BY 4.0 <ArrowRight size={17} />
          </a>
        </section>
        <p className="privacy-note">
          No provider pays for placement in these search results. The catalog is
          a dated research snapshot, not a complete inventory of every care
          option or an emergency service.
        </p>
      </Main>
    </div>
  );
}
