import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import { API_BASE_URL } from "@/src/core/api/api";
import { adminToken } from "@/src/core/auth/auth";
import { adminStyles as s } from "./styles";
import type { FeedbackItem } from "./types";

const FEEDBACK_URL = `${API_BASE_URL}/admin/feedback`;
const authHeaders = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${adminToken}`,
});

const TYPE_META: Record<
  FeedbackItem["type"],
  { label: string; color: string; icon: React.ComponentProps<typeof Ionicons>["name"] }
> = {
  feedback: { label: "Feedback", color: "#2C77F4", icon: "chatbubble-ellipses" },
  issue: { label: "Issue", color: "#FF453A", icon: "warning" },
  suggestion: { label: "Suggestion", color: "#30D158", icon: "bulb" },
};

export function FeedbackManager() {
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(FEEDBACK_URL, { headers: authHeaders() });
      if (!res.ok) throw new Error("Request failed");
      setItems(await res.json());
    } catch {
      Alert.alert("Error", "Could not load feedback");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleResolved = async (item: FeedbackItem) => {
    try {
      const res = await fetch(`${FEEDBACK_URL}/${item.id}`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ resolved: !item.resolved }),
      });
      if (!res.ok) throw new Error("Request failed");
      setItems((cur) =>
        cur.map((i) => (i.id === item.id ? { ...i, resolved: !i.resolved } : i)),
      );
    } catch {
      Alert.alert("Error", "Could not update feedback");
    }
  };

  const remove = async (item: FeedbackItem) => {
    try {
      const res = await fetch(`${FEEDBACK_URL}/${item.id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Request failed");
      setItems((cur) => cur.filter((i) => i.id !== item.id));
    } catch {
      Alert.alert("Error", "Could not delete feedback");
    }
  };

  if (loading) {
    return <ActivityIndicator style={{ marginTop: 40 }} color="#E99B16" size="large" />;
  }

  return (
    <FlatList
      data={items}
      keyExtractor={(i) => String(i.id)}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
      refreshing={loading}
      onRefresh={load}
      ListEmptyComponent={
        <View style={{ alignItems: "center", marginTop: 40 }}>
          <Ionicons name="mail-open-outline" size={48} color="#55555A" />
          <Text style={s.emptyText}>No feedback yet</Text>
        </View>
      }
      renderItem={({ item }) => {
        const meta = TYPE_META[item.type] ?? TYPE_META.feedback;
        return (
          <View style={[s.card, item.resolved && { opacity: 0.55 }]}>
            <View style={st.row}>
              <View style={[st.badge, { borderColor: meta.color }]}>
                <Ionicons name={meta.icon} size={13} color={meta.color} />
                <Text style={[st.badgeText, { color: meta.color }]}>{meta.label}</Text>
              </View>
              <Text style={st.date}>{new Date(item.createdAt).toLocaleString()}</Text>
            </View>
            <Text style={st.message}>{item.message}</Text>
            {item.contact ? <Text style={st.contact}>Contact: {item.contact}</Text> : null}
            <View style={st.actions}>
              <TouchableOpacity style={st.actionBtn} onPress={() => toggleResolved(item)}>
                <Ionicons
                  name={item.resolved ? "refresh" : "checkmark-circle"}
                  size={18}
                  color="#30D158"
                />
                <Text style={[st.actionText, { color: "#30D158" }]}>
                  {item.resolved ? "Reopen" : "Resolve"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.actionBtn} onPress={() => remove(item)}>
                <Ionicons name="trash" size={18} color="#FF453A" />
                <Text style={[st.actionText, { color: "#FF453A" }]}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      }}
    />
  );
}

const st = StyleSheet.create({
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 6,
  },
  badgeText: { fontFamily: "Outfit_500Medium", fontSize: 12 },
  date: { fontFamily: "Outfit_400Regular", fontSize: 12, color: "#8A8A93" },
  message: {
    fontFamily: "Outfit_400Regular",
    fontSize: 15,
    color: "#FFFFFF",
    marginTop: 12,
    lineHeight: 22,
  },
  contact: { fontFamily: "Outfit_400Regular", fontSize: 13, color: "#E99B16", marginTop: 8 },
  actions: { flexDirection: "row", gap: 20, marginTop: 14 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionText: { fontFamily: "Outfit_500Medium", fontSize: 13 },
});
