import { ELDERLY_SAVIOR_PROVIDER_ID } from "../public-form-providers";

// These office statements support a broader geography than the directory's ZIP evidence.
export function pilotServiceArea(providerId: string) {
  switch (providerId) {
    case ELDERLY_SAVIOR_PROVIDER_ID:
      return {
        level: "county",
        state: "NJ",
        counties: [
          "Essex",
          "Union",
          "Passaic",
          "Middlesex",
          "Hudson",
          "Morris",
          "Bergen",
        ],
        source_url: "https://elderlysaviorhc.com/about-us",
        checked_at: "2026-11-29",
        requires_address_confirmation: true,
      };
    case "north-jersey-hp-hp0054400":
      return {
        level: "state",
        state: "NJ",
        service: "Hourly home care",
        source_url: "https://www.wellcarenurses.com/hourly-home-care",
        checked_at: "2026-11-29",
        requires_address_confirmation: true,
      };
  }
}
