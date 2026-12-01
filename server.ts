          notes: caption,
        })
      : {
          issueType: "other" as IssueType,
          title: "WhatsApp Civic Report",
          severity: 3,
          confidence: 70,
          shortDescription: caption,
          reason: "WhatsApp intake.",
          complaintDraft: caption,
          sensitiveSiteVisible: false,
          retakeRequired: false,
          degraded: true,
        };

    const photoUrl = body.imageBase64
      ? (
          await storageProvider.savePhoto({
            base64Data: String(body.imageBase64),
            mimeType: String(body.mimeType || "image/jpeg"),
            prefix: "wa",
          })
        ).url
      : "/src/assets/images/pothole_ar_scan_1796059174388.jpg";

    const result = await createOrMergeTicketCore({
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        departmentId: user.department_id,
      },
      issueType: analysis.issueType,
      title: analysis.title,
      shortDescription: analysis.shortDescription,
      complaintDraft: analysis.complaintDraft,
      aiReason: analysis.reason,
      severity: analysis.severity,
      confidence: analysis.confidence,
      sensitiveSiteVisible: analysis.sensitiveSiteVisible,
      lat,
      lng,
      address,
      photoUrl,
    });

    const replyText = result.merged
      ? `Civic Lens AI: Merged into existing ticket ${result.ticket.code} (${result.distanceMeters}m away). Priority score is now ${result.ticket.priorityScore}.`
      : `Civic Lens AI: Ticket ${result.ticket.code} created & routed to ${result.ticket.departmentName}. Track live updates in Ward 7.`;

    dispatchNotification({
      userId: user.id,
      ticketId: result.ticket.id,
      channel: "whatsapp",
      title: `WhatsApp Reply (${result.ticket.code})`,
      message: replyText,
    });

    res.json({
      ticketId: result.ticket.id,
      ticketCode: result.ticket.code,
      merged: result.merged,
      replyText,
    });
  } catch (err) {
    res.status(400).json({
      error: {
        code: "WHATSAPP_WEBHOOK_FAILED",
        message: err instanceof Error ? err.message : "Failed to process WhatsApp report.",
      },
    });
  }
});

// Global API error handler
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled server error on", req.method, req.originalUrl, err);
  if (res.headersSent) return;
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unexpected server error.",
    },
  });
});

// ============================================================================
// Vite Dev Middleware / Static Production Mounting
// ============================================================================

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  httpServer.listen(CONFIG.port, "0.0.0.0", () => {
    console.log(`Civic Lens AI running on http://0.0.0.0:${CONFIG.port}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export { app };
export default app;
