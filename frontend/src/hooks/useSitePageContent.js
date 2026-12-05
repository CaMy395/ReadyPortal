import { useEffect, useMemo, useState } from "react";

const API_URL = process.env.REACT_APP_API_URL || "http://localhost:3001";

export default function useSitePageContent(pageKey) {
  const [initial] = useState(() => {
    if (pageKey !== "home" || typeof document === "undefined") return null;
    try {
      const data = JSON.parse(document.getElementById("rb-home-startup")?.textContent || "null");
      return Array.isArray(data?.sections) && data.sections.length ? data : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(!initial);
  const [sections, setSections] = useState(initial?.sections || []);
  const [seo, setSeo] = useState(initial?.seo || {});

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`${API_URL}/api/site/pages/${pageKey}`);
        if (!res.ok) throw new Error(`Site content request failed: ${res.status}`);
        const data = await res.json();

        setSections(data.sections || []);
        setSeo(data.seo || {});
      } catch (err) {
        console.error("Failed to load site content:", err);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [pageKey]);

  const sectionsByKey = useMemo(() => {
    const map = {};
    sections.forEach((s) => {
      map[s.section_key] = s;
    });
    return map;
  }, [sections]);

  return { loading, sectionsByKey, seo };
}