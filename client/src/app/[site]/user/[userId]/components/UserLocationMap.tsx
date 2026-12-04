"use client";

interface UserLocationMapProps {
  country: string;
  region: string;
  city: string;
  className?: string;
}

// Disabled to prevent outbound browser requests to api.mapbox.com.
export function UserLocationMap(_props: UserLocationMapProps) {
  return null;
}
