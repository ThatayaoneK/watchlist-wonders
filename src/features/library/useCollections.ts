import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { queryKeys } from "@/lib/queryKeys";
import { collectionService } from "@/services/collections";

export function useCollections() {
  return useQuery({ queryKey: queryKeys.collections, queryFn: () => collectionService.getCollections() });
}

export function useCollectionActions() {
  const client = useQueryClient();
  const { toast } = useToast();
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.collections });
  const onError = (error: unknown) => {
    toast({ title: "Couldn't change the collection", description: getSafeErrorMessage(error, "Please try again."), variant: "destructive" });
  };
  return {
    create: useMutation({ mutationFn: (name: string) => collectionService.createCollection(name), onSuccess: refresh, onError }),
    rename: useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => collectionService.renameCollection(id, name), onSuccess: refresh, onError }),
    remove: useMutation({
      mutationFn: (id: string) => collectionService.deleteCollection(id),
      onSuccess: async () => { await refresh(); await client.invalidateQueries({ queryKey: queryKeys.bookmarks.all }); },
      onError,
    }),
  };
}
