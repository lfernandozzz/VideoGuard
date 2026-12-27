import { publicProcedure, router } from "./trpc";
import { createCamera, createLocation, createNvr, createSecurityEvent, deleteNvr, listCameras, listLocations, listNvrs, listSecurityEvents } from "./db";
import { z } from "zod";

export const appRouter = router({
  cameras: router({
    list: publicProcedure.query(() => listCameras()),
    create: publicProcedure
      .input(z.object({
        name: z.string().trim().min(1).max(120),
        location: z.string().trim().min(1).max(120),
        protocol: z.enum(["ONVIF", "RTSP"]),
        stream: z.string().trim().min(1),
      }))
      .mutation(({ input }) => createCamera({ ...input, status: "online" })),
  }),

  locations: router({
    list: publicProcedure.query(() => listLocations()),
    create: publicProcedure
      .input(z.object({ name: z.string().trim().min(1).max(120) }))
      .mutation(({ input }) => createLocation(input)),
  }),

  nvrs: router({
    list: publicProcedure.query(() => listNvrs()),
    create: publicProcedure.input(z.object({
      name: z.string().trim().min(1).max(120),
      manufacturer: z.string().trim().min(1).max(60),
      host: z.string().trim().min(1).max(180),
      rtspPort: z.number().int().min(1).max(65535).default(554),
      username: z.string().trim().min(1).max(120),
      password: z.string().min(1),
      channelCount: z.number().int().min(1).max(2048),
    })).mutation(({ input }) => createNvr({ ...input, status: "unknown" })),
    delete: publicProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ input }) => deleteNvr(input.id)),
  }),

  events: router({
    list: publicProcedure.query(() => listSecurityEvents()),
    create: publicProcedure
      .input(z.object({
        type: z.string().trim().min(1).max(60),
        title: z.string().trim().min(1).max(160),
        camera: z.string().trim().min(1).max(120),
        location: z.string().trim().min(1).max(120),
        severity: z.enum(["high", "medium", "info"]),
      }))
      .mutation(({ input }) => createSecurityEvent(input)),
  }),
});

export type AppRouter = typeof appRouter;
