import { serve } from "@hono/node-server";
import { Hono } from "hono";

const app = new Hono();
const port = Number(process.env.PORT || 3101);

app.get("/healthz", (c) => c.json({ status: "ok" }));

app.get("/route/v1/:profile/:coords", (c) => {
  const coordinates = c.req
    .param("coords")
    .split(";")
    .map((pair) => pair.split(",").map(Number))
    .filter((pair) => pair.length === 2 && pair.every(Number.isFinite));

  if (coordinates.length < 2) return c.json({ error: "Not enough coordinates" }, 400);

  return c.json({
    routes: [{ geometry: { type: "LineString", coordinates }, distance: 1234, duration: 456 }],
  });
});

app.get("/search", (c) =>
  c.json(/nowhere/i.test(c.req.query("q") ?? "") ? [] : [
    {
      place_id: 1,
      display_name: `${c.req.query("q") ?? "Sample Place"}, Test City`,
      lat: "37.7749",
      lon: "-122.4194",
      boundingbox: ["37.70", "37.81", "-122.52", "-122.35"],
    },
  ]),
);

serve({ fetch: app.fetch, port }, () => {
  console.log(`mock services running on http://localhost:${port}`);
});
