import { useState } from "react";
import { Link } from "react-router-dom";
import { Link2, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { auth } from "@/lib/firebase";
import { queryKeys } from "@/lib/queryKeys";
import { createSocialLinkCode, disconnectSocialAccount, getSocialStatus, startSocialConnection } from "@/services/functions";
import type { SocialLinkCodeResponse, SocialPlatform } from "@watchmarks/shared/capture";

const NAMES: Record<SocialPlatform, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" };

export function ConnectionsCard() {
  const client = useQueryClient();
  const { toast } = useToast();
  const [code, setCode] = useState<(SocialLinkCodeResponse & { platform: SocialPlatform }) | null>(null);
  const status = useQuery({ queryKey: queryKeys.social, queryFn: getSocialStatus, retry: 1, refetchInterval: code ? 5000 : false });
  const onError = (error: unknown) => toast({ title: "That didn't work", description: getSafeErrorMessage(error, "Please try again."), variant: "destructive" });
  const connect = useMutation({ mutationFn: async (platform: SocialPlatform) => ({ ...await createSocialLinkCode(platform), platform }), onSuccess: setCode, onError });
  const admin = useQuery({ queryKey: ["is-admin", auth.currentUser?.uid], queryFn: async () => (await auth.currentUser?.getIdTokenResult())?.claims.admin === true });
  const setUp = useMutation({ mutationFn: startSocialConnection, onSuccess: ({ url }) => window.location.assign(url), onError });
  const disconnect = useMutation({ mutationFn: disconnectSocialAccount, onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.social }), onError });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" />Save from your socials</CardTitle>
        <CardDescription>Send a post to the Watchmarks account and it lands in your library. Watchmarks never asks for your social media password.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status.isLoading ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Checking connections" />
          : status.isError ? <p role="alert" className="text-sm text-muted-foreground">Could not check your connections. <button type="button" className="text-primary underline" onClick={() => void status.refetch()}>Try again</button></p>
          : status.data?.connections.map((item) => {
            const waiting = code?.platform === item.platform && !item.linked;
            return (
              <div key={item.platform} className="space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium">{NAMES[item.platform]}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.linked ? `Connected${item.linkedUsername ? ` as @${item.linkedUsername}` : ""}` : item.available ? "Not connected" : "Not available yet. Share posts to Watchmarks from the app's share menu instead."}
                    </p>
                  </div>
                  {item.linked
                    ? <Button size="sm" variant="outline" disabled={disconnect.isPending} onClick={() => { setCode(null); disconnect.mutate(item.platform); }}>Disconnect</Button>
                    : !item.available ? admin.data && <Button size="sm" variant="outline" disabled={setUp.isPending} onClick={() => setUp.mutate(item.platform)}>Set up</Button>
                    : <Button size="sm" disabled={connect.isPending} onClick={() => connect.mutate(item.platform)}>{waiting ? "New code" : "Connect"}</Button>}
                </div>
                {waiting && code && (
                  <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm" role="status">
                    <p>Send this message to {item.accountUsername ? `@${item.accountUsername}` : "the Watchmarks account"} within 15 minutes:</p>
                    <p className="my-2 select-all font-mono text-lg font-semibold">{code.message}</p>
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => { void navigator.clipboard.writeText(code.message).then(() => toast({ title: "Copied" })); }}>Copy</Button>
                      {code.chatUrl && <Button size="sm" variant="secondary" asChild><a href={code.chatUrl} target="_blank" rel="noopener noreferrer">Open the chat</a></Button>}
                    </div>
                  </div>
                )}
                {item.linked && (
                  <p className="text-xs text-muted-foreground">
                    Send @{item.accountUsername ?? "watchmarks"} a post, a link or a screenshot.
                    {item.platform !== "tiktok" && ` You can also mention it in a comment, or comment ${status.data.commands.join(" or ")} on one of its posts.`}
                  </p>
                )}
              </div>
            );
          })}
        <p className="border-t border-border pt-4 text-xs text-muted-foreground">
          Instagram and Facebook do not let apps read your saved collections. You can <Link to="/import?from=social" className="text-primary underline">import them from your own data download</Link>.
        </p>
      </CardContent>
    </Card>
  );
}
