import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { getProfilePicture, setProfilePicture } from "@/services/functions";

const SIZE = 256;

/** The middle of the picture as a small square, so that it fits in the database. */
async function makeSmall(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't make the picture smaller");
  // JPEG has no see-through parts.
  context.fillStyle = "#141414";
  context.fillRect(0, 0, SIZE, SIZE);
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  picture.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export function useAvatar() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ["profile-picture", user?.uid];
  const { data } = useQuery({ queryKey, queryFn: getProfilePicture, enabled: !!user, staleTime: Infinity });
  const save = useMutation({
    mutationFn: async (file: File | null) => setProfilePicture(file && await makeSmall(file)),
    onSuccess: async (image) => { await queryClient.cancelQueries({ queryKey }); queryClient.setQueryData(queryKey, image); },
    onError: (error) => console.error("The profile picture was not saved", error),
  });
  const change = (file: File | null): Promise<boolean> => save.mutateAsync(file).then(() => true, () => false);
  return { avatarUrl: data ?? null, uploading: save.isPending, uploadAvatar: (file: File) => change(file), deleteAvatar: () => change(null) };
}
