import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { socialService } from "@/services/social";

export const PROFILE_QUERY = "public-profile";

/** The name the person chose, here or in the app. */
export function useDisplayName(): string | null {
  const { user } = useAuth();
  const { data } = useQuery({ queryKey: [PROFILE_QUERY, user?.uid], queryFn: () => socialService.getUserPublicProfile(user!.uid), enabled: !!user });
  return data?.display_name?.trim() || null;
}
