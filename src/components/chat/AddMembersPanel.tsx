"use client";

import Avatar from "../common/Avatar";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AddMembersPanelProps } from "@/src/types";
import { ArrowLeft, Search, Users } from "lucide-react";
import { useAddGroupMembers, useSearchUsers } from "@/src/hooks";

export default function AddMembersPanel({
  onBack,
  onAdded,
  conversationId,
  existingMemberIds,
}: AddMembersPanelProps) {
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const t = useTranslations("screen.AddMember");

  const addMembers = useAddGroupMembers();
  const userSearch = useSearchUsers(search.trim());
  const fetchedUsers = useMemo(
    () => userSearch.data?.pages.flat() ?? [],
    [userSearch.data],
  );

  const existingMemberIdSet = useMemo(
    () => new Set(existingMemberIds),
    [existingMemberIds],
  );

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return fetchedUsers;

    return fetchedUsers.filter((user) => {
      const name = user.full_name || user.username || "";

      return (
        name.toLowerCase().includes(query) ||
        (user.username ?? "").toLowerCase().includes(query) ||
        (user.email ?? "").toLowerCase().includes(query)
      );
    });
  }, [fetchedUsers, search]);

  const selectedMemberIds = selectedIds.filter(
    (userId) => !existingMemberIdSet.has(userId),
  );

  const toggleUser = (userId: string) => {
    setSelectedIds((previous) =>
      previous.includes(userId)
        ? previous.filter((id) => id !== userId)
        : [...previous, userId],
    );
  };

  const handleAddMembers = async () => {
    if (!selectedMemberIds.length) return;

    try {
      await addMembers.mutateAsync({
        conversationId,
        memberIds: selectedMemberIds,
      });

      setSelectedIds([]);
      onAdded();
    } catch (error) {
      console.error("Failed to add group members:", error);
    }
  };

  return (
    <aside className="flex h-full w-full min-w-0 flex-col overflow-hidden border-l border-border bg-background">
      {/* Header */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to group information"
          className="rounded-full cursor-pointer p-1 hover:bg-accent"
        >
          <ArrowLeft className="size-5" />
        </button>

        <h2 className="text-sm font-semibold text-foreground">
          {t("addMembers")}
        </h2>
      </div>

      {/* Search */}
      <div className="shrink-0 p-3">
        <div className="flex h-10 items-center gap-2 rounded-full bg-muted px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />

          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />

          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-xs text-muted-foreground"
            >
              {t("clear")}
            </button>
          )}
        </div>
      </div>

      {/* Users */}
      <div className="min-h-0 flex-1 overflow-y-auto chat-scrollbar px-3">
        {userSearch.isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Loading users…
          </p>
        ) : userSearch.isError ? (
          <p
            role="alert"
            className="py-10 text-center text-sm text-destructive"
          >
            {userSearch.error instanceof Error
              ? userSearch.error.message
              : "Unable to load users."}
          </p>
        ) : filteredUsers.length > 0 ? (
          <div className="space-y-1">
            {filteredUsers.map((user) => {
              const name = user.full_name || user.username || "Unknown user";
              const isSelected = selectedIds.includes(user.id);
              const isAlreadyInGroup = existingMemberIdSet.has(user.id);

              return (
                <div
                  key={user.id}
                  className="flex items-center gap-3 rounded-lg px-1 py-2.5 hover:bg-accent"
                >
                  <Avatar
                    src={user.avatar_url}
                    name={name}
                    size={36}
                    className="size-9 shrink-0"
                  />

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {name}
                    </p>

                    {user.username && (
                      <p className="truncate text-xs text-muted-foreground">
                        @{user.username}
                      </p>
                    )}
                    {user.email && (
                      <p className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </p>
                    )}
                  </div>

                  {isAlreadyInGroup ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t("alreadyInGroup")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => toggleUser(user.id)}
                      className={`shrink-0 cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        isSelected
                          ? "bg-chart-4/10 text-chart-4"
                          : "bg-chart-4 text-white hover:bg-chart-5"
                      }`}
                    >
                      {isSelected ? t("selected") : t("select")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <Users className="size-8 text-muted-foreground" />

            <p className="text-sm font-medium text-foreground">
              {t("noUsersFound")}
            </p>

            <p className="text-xs text-muted-foreground">
              {t("tryAnotherSearch")}
            </p>
          </div>
        )}
        {userSearch.hasNextPage && (
          <button
            type="button"
            onClick={() => void userSearch.fetchNextPage()}
            disabled={userSearch.isFetchingNextPage}
            className="w-full py-3 text-center text-xs text-chart-4 disabled:opacity-60"
          >
            {userSearch.isFetchingNextPage ? "Loading…" : "Load more users"}
          </button>
        )}
      </div>

      {/* Footer */}
      <div className="shrink-0 border-t border-border p-3">
        {addMembers.isError && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {addMembers.error instanceof Error
              ? addMembers.error.message
              : "Unable to add members."}
          </p>
        )}
        <button
          type="button"
          onClick={handleAddMembers}
          disabled={!selectedMemberIds.length || addMembers.isPending}
          className="h-10 w-full cursor-pointer rounded-lg bg-chart-4 text-sm font-medium text-white transition-colors hover:bg-chart-5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {addMembers.isPending
            ? "Adding Members..."
            : `Add ${selectedMemberIds.length} Members`}
        </button>
      </div>
    </aside>
  );
}
