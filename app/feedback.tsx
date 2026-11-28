import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

import { API_BASE_URL } from "@/src/core/api/api";

type FeedbackType = "feedback" | "issue" | "suggestion";

const TYPES: { key: FeedbackType; label: string; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
  { key: "issue", label: "Report issue", icon: "warning" },
  { key: "suggestion", label: "Suggestion", icon: "bulb" },
  { key: "feedback", label: "Feedback", icon: "chatbubble-ellipses" },
];

const MAX_LENGTH = 1000;

export default function FeedbackScreen() {
  const router = useRouter();
  const [type, setType] = useState<FeedbackType>("issue");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const trimmed = message.trim();
    if (trimmed.length < 5) {
      setError("Please write at least a few words so we can help.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, message: trimmed, contact: contact.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not send your message");
      }
      setSent(true);
      setMessage("");
      setContact("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send your message");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LinearGradient colors={["#000000", "#050508", "#111116"]} style={st.bg}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={st.content}
          keyboardShouldPersistTaps="handled"
        >
          <View style={st.header}>
            <TouchableOpacity
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
              style={st.backBtn}
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={24} color="#FFF" />
            </TouchableOpacity>
            <Text style={st.title}>Help & Feedback</Text>
            <View style={{ width: 40 }} />
          </View>

          {sent ? (
            <View style={st.card}>
              <Ionicons name="checkmark-circle" size={56} color="#30D158" style={{ alignSelf: "center" }} />
              <Text style={st.sentTitle}>Thank you!</Text>
              <Text style={st.sentText}>
                Your message has been sent to the BUZZ team.
              </Text>
              <TouchableOpacity style={st.primaryBtn} onPress={() => setSent(false)}>
                <Text style={st.primaryBtnText}>Send another</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={st.card}>
              <Text style={st.label}>WHAT IS THIS ABOUT?</Text>
              <View style={st.typeRow}>
                {TYPES.map((t) => {
                  const active = type === t.key;
                  return (
                    <TouchableOpacity
                      key={t.key}
                      style={[st.typeChip, active && st.typeChipActive]}
                      onPress={() => setType(t.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Ionicons name={t.icon} size={16} color={active ? "#000" : "#8A8A93"} />
                      <Text style={[st.typeText, active && { color: "#000" }]}>{t.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={st.label}>MESSAGE</Text>
              <TextInput
                style={[st.input, st.multiline]}
                placeholder="Tell us what happened or what we could improve…"
                placeholderTextColor="#55555A"
                value={message}
                onChangeText={setMessage}
                multiline
                maxLength={MAX_LENGTH}
                textAlignVertical="top"
              />
              <Text style={st.counter}>
                {message.length}/{MAX_LENGTH}
              </Text>

              <Text style={st.label}>CONTACT (OPTIONAL)</Text>
              <TextInput
                style={st.input}
                placeholder="Email or phone, if you'd like a reply"
                placeholderTextColor="#55555A"
                value={contact}
                onChangeText={setContact}
                autoCapitalize="none"
                maxLength={150}
              />

              {error ? <Text style={st.error}>{error}</Text> : null}

              <TouchableOpacity
                style={[st.primaryBtn, submitting && { opacity: 0.6 }]}
                onPress={submit}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <Text style={st.primaryBtnText}>Send</Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const st = StyleSheet.create({
  bg: { flex: 1 },
  content: { padding: 20, paddingTop: 48, alignItems: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    maxWidth: 560,
    marginBottom: 20,
  },
  backBtn: { padding: 8, width: 40 },
  title: { fontFamily: "Outfit_700Bold", fontSize: 22, color: "#FFFFFF" },
  card: {
    width: "100%",
    maxWidth: 560,
    backgroundColor: "rgba(20,20,25,0.6)",
    borderRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  label: {
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
    color: "#8A8A93",
    letterSpacing: 0.6,
    marginBottom: 8,
    marginTop: 4,
  },
  typeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  typeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  typeChipActive: { backgroundColor: "#E99B16", borderColor: "#E99B16" },
  typeText: { fontFamily: "Outfit_500Medium", fontSize: 13, color: "#B0B0B8" },
  input: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    padding: 14,
    fontSize: 15,
    fontFamily: "Outfit_400Regular",
    color: "#FFFFFF",
    backgroundColor: "rgba(0,0,0,0.4)",
    marginBottom: 8,
  },
  multiline: { minHeight: 130 },
  counter: {
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
    color: "#55555A",
    textAlign: "right",
    marginBottom: 12,
  },
  error: { fontFamily: "Outfit_500Medium", fontSize: 13, color: "#FF453A", marginBottom: 12 },
  primaryBtn: {
    backgroundColor: "#E99B16",
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  primaryBtnText: { fontFamily: "Outfit_700Bold", fontSize: 16, color: "#000" },
  sentTitle: {
    fontFamily: "Outfit_700Bold",
    fontSize: 22,
    color: "#FFF",
    textAlign: "center",
    marginTop: 12,
  },
  sentText: {
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    color: "#8A8A93",
    textAlign: "center",
    marginVertical: 8,
  },
});
