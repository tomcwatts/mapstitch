export function normalizeProfile(profile: string) {
  switch (profile) {
    case "walking":
      return "foot";
    case "driving":
      return "car";
    case "cycling":
      return "bike";
    default:
      return profile;
  }
}
