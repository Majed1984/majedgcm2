import { format } from "date-fns";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view fleet list." });
    }
    const items = await prisma.equipment.findMany({
      orderBy: { createdAt: "desc" }
    });
    res.json(maskEntity(items, role));
  });

  router.get("/dashboard/action-items", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view fleet action items." });
    }

    try {
      const maskFleet = shouldMask(role, "fleet_rates");
      const now = new Date();
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      // 1. Assignments active longer than 30 days
      const longActiveAssignments = await prisma.equipmentAssignment.findMany({
        where: {
          status: "ACTIVE",
          startDate: { lte: thirtyDaysAgo }
        },
        include: {
          equipment: true,
          project: true,
          client: true
        },
        orderBy: { startDate: "asc" }
      });

      const longRunningAssignments = longActiveAssignments.map(a => {
        const start = new Date(a.startDate);
        const daysActive = Math.max(0, Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
        return {
          id: a.id,
          code: a.code,
          equipmentId: a.equipmentId,
          equipmentName: a.equipment?.name || "Equipment",
          equipmentCode: a.equipment?.code || "",
          equipmentType: a.equipment?.type || "Machinery",
          assignmentType: a.assignmentType === "PROJECT" ? "Project" : "Rental",
          projectName: a.project?.title || null,
          clientName: a.client?.name || null,
          startDate: a.startDate ? a.startDate.toISOString().split("T")[0] : "",
          endDate: a.endDate ? a.endDate.toISOString().split("T")[0] : null,
          dailyRate: maskFleet ? "Restricted" : a.dailyRate,
          daysActive
        };
      });

      // 2. Usage logs pending invoicing (status: DRAFT)
      const pendingUsages = await prisma.equipmentUsage.findMany({
        where: {
          status: "DRAFT"
        },
        include: {
          equipment: true
        },
        orderBy: { date: "desc" }
      });

      const pendingUsageLogs = pendingUsages.map(u => ({
        id: u.id,
        code: u.code,
        equipmentId: u.equipmentId,
        equipmentName: u.equipment?.name || "Equipment",
        equipmentCode: u.equipment?.code || "",
        date: u.date ? u.date.toISOString().split("T")[0] : "",
        hoursUsed: u.hoursUsed,
        cost: maskFleet ? "Restricted" : u.cost,
        status: u.status,
        operatorName: u.operatorName || null
      }));

      // 3. Equipment currently unavailable (status: MAINTENANCE or ASSIGNED)
      const unavailableList = await prisma.equipment.findMany({
        where: {
          status: { not: "AVAILABLE" }
        },
        include: {
          assignments: {
            where: { status: "ACTIVE" },
            include: { project: true, client: true },
            take: 1,
            orderBy: { createdAt: "desc" }
          }
        },
        orderBy: { updatedAt: "desc" }
      });

      const unavailableEquipment = unavailableList.map(eq => {
        const activeAssig = eq.assignments?.[0];
        let daysActive = 0;
        if (activeAssig?.startDate) {
          daysActive = Math.max(0, Math.floor((now.getTime() - new Date(activeAssig.startDate).getTime()) / (1000 * 60 * 60 * 24)));
        }
        return {
          id: eq.id,
          code: eq.code,
          name: eq.name,
          type: eq.type,
          status: eq.status === "MAINTENANCE" ? "Maintenance" : "Assigned",
          dailyRate: maskFleet ? "Restricted" : eq.dailyRate,
          assignmentInfo: activeAssig ? {
            id: activeAssig.id,
            type: activeAssig.assignmentType === "PROJECT" ? "Project" : "Rental",
            target: activeAssig.assignmentType === "PROJECT" ? (activeAssig.project?.title || "Internal Project") : (activeAssig.client?.name || "Client Rental"),
            startDate: activeAssig.startDate.toISOString().split("T")[0],
            daysActive
          } : null
        };
      });

      res.json({
        longRunningAssignments,
        pendingUsageLogs,
        unavailableEquipment
      });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to load fleet action items" });
    }
  });


  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot add fleet equipment." });
    }
    try {
      const year = new Date().getFullYear();
      const count = await prisma.equipment.count();
      const code = req.body.code || `EQ-${year}-${String(count + 1).padStart(6, '0')}`;
      
      const eq = await prisma.equipment.create({
        data: {
          code,
          name: req.body.name,
          type: req.body.type,
          dailyRate: parseFloat(req.body.dailyRate),
          status: req.body.status || "AVAILABLE"
        }
      });

      await logAudit(
        "CREATE",
        "Equipment",
        eq.id,
        `Registered heavy equipment ${eq.name} (${eq.type})`,
        role
      );

      res.json(eq);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to add fleet equipment" });
    }
  });

  // --- Fleet Usage Endpoints ---

  router.get("/usage", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view equipment usage." });
    }
    const items = await prisma.equipmentUsage.findMany({
      include: { equipment: true },
      orderBy: { date: "desc" }
    });
    res.json(maskEntity(items, role));
  });


  router.post("/usage", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "fleet", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot log equipment usage." });
    }
    try {
      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `EQU-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const eq = await prisma.equipment.findUnique({ where: { id: req.body.equipmentId } });
      if (!eq) return res.status(404).json({ error: "Equipment asset not found" });

      const hours = parseFloat(req.body.hoursUsed);
      if (isNaN(hours) || hours <= 0) {
        return res.status(400).json({ error: "hoursUsed must be a positive number." });
      }
      const hourlyRate = req.body.rate !== undefined && req.body.rate !== ""
        ? parseFloat(req.body.rate)
        : (Number(eq.dailyRate || 0) > 0 ? Number(eq.dailyRate) / 8 : 50.0);
      const cost = Math.round(((hours * hourlyRate) + Number.EPSILON) * 100) / 100;

      const requestedStatus = req.body.status || "DRAFT";
      if (!["DRAFT", "LOGGED"].includes(requestedStatus) && !hasPermission(role, "fleet", "approve")) {
        return res.status(403).json({ error: "New equipment usage logs must start in DRAFT status." });
      }

      const usage = await prisma.equipmentUsage.create({
        data: {
          code,
          equipmentId: req.body.equipmentId,
          projectId: req.body.projectId || null,
          date: new Date(req.body.date),
          hoursUsed: hours,
          cost,
          status: requestedStatus,
          operatorName: req.body.operatorName || null
        }
      });

      await logAudit(
        "CREATE",
        "EquipmentUsage",
        usage.id,
        `Logged heavy equipment usage for eq ${usage.equipmentId} on ${req.body.date}`,
        user || role
      );

      res.json(maskEntity(usage, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to log equipment usage" });
    }
  });


  router.put("/usage/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (
      !hasPermission(role, "fleet", "edit") &&
      !hasPermission(role, "fleet", "approve") &&
      !hasPermission(role, "projects", "edit") &&
      !hasPermission(role, "finance", "approve")
    ) {
      return res.status(403).json({ error: "Access denied: Role cannot modify equipment usage logs." });
    }
    try {
      const usageBefore = await prisma.equipmentUsage.findUnique({
        where: { id: req.params.id },
        include: { equipment: true }
      });
      if (!usageBefore) return res.status(404).json({ error: "Usage record not found" });

      if (["INVOICED", "INVOICE_READY", "APPROVED"].includes(usageBefore.status) && req.body.status === "DRAFT") {
        return res.status(400).json({
          error: `Cannot revert equipment usage ${usageBefore.code} from '${usageBefore.status}' back to DRAFT.`
        });
      }

      if (req.body.status === "INVOICE_READY" || req.body.status === "INVOICED" || req.body.status === "APPROVED") {
        if (!hasPermission(role, "fleet", "approve") && !hasPermission(role, "fleet", "edit") && !hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "approve")) {
          return res.status(403).json({ error: "Access denied: Unauthorized role to approve usage." });
        }
      }

      const usage = await prisma.equipmentUsage.update({
        where: { id: req.params.id },
        data: {
          status: req.body.status,
          hoursUsed: req.body.hoursUsed !== undefined ? parseFloat(req.body.hoursUsed) : undefined,
          cost: req.body.cost !== undefined ? parseFloat(req.body.cost) : undefined,
          operatorName: req.body.operatorName !== undefined ? req.body.operatorName : undefined,
        }
      });

      const year = new Date().getFullYear();

      // Generate InvoiceReadyRecord idempotently once per EquipmentUsage using deterministic source_key
      if (
        (req.body.status === "INVOICE_READY" || req.body.status === "APPROVED") &&
        !["INVOICE_READY", "APPROVED", "INVOICED"].includes(usageBefore.status) &&
        usageBefore.projectId
      ) {
        try {
          const deterministicSourceKey = `FLEET-USAGE-${usage.id}`;
          const existingIrr = await prisma.invoiceReadyRecord.findFirst({
            where: { source_key: deterministicSourceKey }
          });
          if (!existingIrr) {
            const project = await prisma.project.findUnique({
              where: { id: usageBefore.projectId },
              include: { contract: true }
            });
            if (project && project.contract) {
              const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
              const irrCode = `IRR-EQ-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
              
              // Standard 25% commercial markup on heavy machinery rate for client billing
              const billingAmount = Math.round(((usage.cost * 1.25) + Number.EPSILON) * 100) / 100;
              const vatAmount = Math.round(((billingAmount * 0.15) + Number.EPSILON) * 100) / 100;
              const totalAmount = Math.round(((billingAmount + vatAmount) + Number.EPSILON) * 100) / 100;

              await prisma.invoiceReadyRecord.create({
                data: {
                  code: irrCode,
                  sourceModule: "equipment",
                  sourceType: "fleet_usage",
                  source_module: "EQUIPMENT",
                  source_type: "FLEET_USAGE",
                  source_key: deterministicSourceKey,
                  clientId: project.contract.clientId,
                  client_id: project.contract.clientId,
                  contractId: project.contractId,
                  contract_id: project.contractId,
                  projectId: project.id,
                  project_id: project.id,
                  description: `Fleet Logistics: Heavy Equipment ${usageBefore.equipment.name} (${usageBefore.equipment.type}) - ${usage.hoursUsed} hrs logged on ${format(new Date(usageBefore.date), "yyyy-MM-dd")}`,
                  amount: billingAmount,
                  billing_amount: billingAmount,
                  total_billable_amount: billingAmount,
                  total_billing: billingAmount,
                  vatAmount,
                  totalAmount,
                  status: "PENDING",
                  createdBy: "SYSTEM"
                }
              });
            }
          }
        } catch (irrError) {
          console.error("Failed to auto-create InvoiceReadyRecord for Fleet Usage:", irrError);
        }
      }

      await logAudit(
        "UPDATE",
        "EquipmentUsage",
        usage.id,
        `Updated fleet usage status to ${usage.status} for equipment ${usageBefore.equipment.name}`,
        user || role
      );

      res.json(maskEntity(usage, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update fleet usage" });
    }
  });

  // --- Procurement Endpoints ---


  router.get("/assignments", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied." });
    }
    const items = await prisma.equipmentAssignment.findMany({
      include: { equipment: true, project: true, client: true },
      orderBy: { createdAt: "desc" }
    });
    const formatted = items.map(a => ({
      ...a,
      contractId: a.project?.contractId || null
    }));
    res.json(maskEntity(formatted, role));
  });

  router.post("/assignments", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "create")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
      const code = `EQA-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
      
      const {
        equipmentId,
        assignmentType,
        projectId,
        clientId,
        startDate,
        endDate,
        dailyRate,
        status
      } = req.body;

      const eq = await prisma.equipment.findUnique({ where: { id: equipmentId } });
      if (!eq) return res.status(404).json({ error: "Equipment not found." });
      if (eq.status === "ASSIGNED" || eq.status === "MAINTENANCE") {
        return res.status(400).json({
          error: `Equipment ${eq.code} (${eq.name}) is currently ${eq.status} and cannot be double-booked.`,
          code: "EQUIPMENT_UNAVAILABLE"
        });
      }

      const item = await prisma.equipmentAssignment.create({
        data: {
          code,
          equipmentId,
          assignmentType: assignmentType || "PROJECT",
          projectId: projectId || null,
          clientId: clientId || null,
          startDate: new Date(startDate),
          endDate: endDate ? new Date(endDate) : null,
          dailyRate: parseFloat(dailyRate) || 0,
          status: status || "ACTIVE"
        },
        include: { equipment: true, project: true, client: true }
      });

      await prisma.equipment.update({
        where: { id: item.equipmentId },
        data: { status: "ASSIGNED" }
      });

      const responseItem = {
        ...item,
        contractId: item.project?.contractId || req.body.contractId || null
      };

      res.status(201).json(maskEntity(responseItem, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create assignment" });
    }
  });

  router.put("/assignments/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const { status, assignmentType, projectId, clientId, startDate, endDate, dailyRate } = req.body;
      const dataToUpdate: Record<string, any> = {};
      if (status !== undefined) dataToUpdate.status = status;
      if (assignmentType !== undefined) dataToUpdate.assignmentType = assignmentType;
      if (projectId !== undefined) dataToUpdate.projectId = projectId || null;
      if (clientId !== undefined) dataToUpdate.clientId = clientId || null;
      if (startDate !== undefined) dataToUpdate.startDate = new Date(startDate);
      if (endDate !== undefined) dataToUpdate.endDate = endDate ? new Date(endDate) : null;
      if (dailyRate !== undefined && dailyRate !== "Restricted") dataToUpdate.dailyRate = parseFloat(dailyRate);
      
      const item = await prisma.equipmentAssignment.update({
        where: { id: req.params.id },
        data: dataToUpdate,
        include: { equipment: true, project: true, client: true }
      });

      if (status === "RETURNED" || status === "Returned") {
        const [otherActive, activeMaint] = await Promise.all([
          prisma.equipmentAssignment.count({
            where: { equipmentId: item.equipmentId, id: { not: item.id }, status: { in: ["ACTIVE", "Active"] } }
          }),
          prisma.equipmentMaintenance.count({
            where: { equipmentId: item.equipmentId, status: { in: ["IN_PROGRESS", "WAITING_PARTS"] } }
          })
        ]);
        const nextEqStatus = activeMaint > 0 ? "MAINTENANCE" : (otherActive > 0 ? "ASSIGNED" : "AVAILABLE");
        await prisma.equipment.update({
          where: { id: item.equipmentId },
          data: { status: nextEqStatus }
        });
      }
      res.json(maskEntity(item, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update assignment" });
    }
  });

  // --- Maintenance Module Endpoints ---

  async function ensureMaintenanceSeeded() {
    try {
      const count = await prisma.equipmentMaintenance.count();
      if (count > 0) return;

      const equipmentList = await prisma.equipment.findMany({ take: 10 });
      if (equipmentList.length === 0) return;

      const year = new Date().getFullYear();
      const sampleMaintenanceData = [
        {
          eqIndex: 0,
          serviceType: "INSPECTION_SAFETY",
          priority: "HIGH",
          status: "IN_PROGRESS",
          title: "Aramco & TUV 6-Month Crane Load Test & Third-Party Safety Certification",
          description: "Annual heavy mobile crane load deflection test, wire rope non-destructive testing (NDT), hydraulic boom pressure calibration, and safe load indicator (SLI) certification.",
          scheduledDate: new Date(),
          meterHours: 3450,
          technicianName: "Eng. Tariq Al-Ghamdi (TUV Certified Inspector)",
          workshopVendor: "TUV Rheinland Middle East / Fleet Workshop",
          partsCost: 1800,
          laborCost: 4500,
          sparePartsUsed: "SLI Load Sensor Cable, Calibration Shims, Hydraulic Test Couplings",
          notes: "NDT inspection passed on main boom section 1-3. Final certification document pending SLI load cell test sign-off.",
          vendorInvoiceNo: "TUV-RYD-2026-8819",
          setEquipmentMaintenance: true
        },
        {
          eqIndex: 1,
          serviceType: "BREAKDOWN",
          priority: "CRITICAL",
          status: "WAITING_PARTS",
          title: "Rough Terrain Crane Boom Telescope Cylinder Seal Overhaul",
          description: "Severe hydraulic oil weeping from section 2 telescope cylinder head seal. Cylinder removed for bench reseal and rod honing.",
          scheduledDate: new Date(Date.now() - 3 * 86400000),
          meterHours: 4120,
          technicianName: "Mustafa Kamal (Lead Hydraulics Specialist)",
          workshopVendor: "Central Heavy Equipment Workshop - Yard 3",
          partsCost: 6500,
          laborCost: 2800,
          sparePartsUsed: "Tadano OEM Hydraulic Cylinder Seal Kit (P/N 992-0482-1), 120L ISO VG 46 Anti-Wear Hydraulic Fluid",
          notes: "Replacement seal kit dispatched from Dammam central depot. Expected arrival tomorrow morning.",
          vendorInvoiceNo: "WO-HYD-9941",
          setEquipmentMaintenance: true
        },
        {
          eqIndex: 4,
          serviceType: "OIL_SERVICE",
          priority: "MEDIUM",
          status: "COMPLETED",
          title: "500-Hour Scheduled Engine Oil & Full Filter Cartridge Service",
          description: "Engine oil replacement, primary & secondary fuel filters, engine air filters, hydraulic return filters, and complete chassis grease points lubricated.",
          scheduledDate: new Date(Date.now() - 7 * 86400000),
          completedDate: new Date(Date.now() - 6 * 86400000),
          meterHours: 2500,
          technicianName: "Ahmed Al-Dossari",
          workshopVendor: "Zahid Tractor Certified Field Service",
          partsCost: 2850,
          laborCost: 1100,
          sparePartsUsed: "CAT 1R-0716 Engine Oil Filter, 1R-0770 Fuel Separator, 65L Cat DEO 15W-40 Oil, 6x Grease Cartridges",
          notes: "Equipment tested under full excavating load cycle for 45 minutes with zero fluid leaks. Released back to project duty.",
          vendorInvoiceNo: "ZH-SRV-2026-4412",
          setEquipmentMaintenance: false
        },
        {
          eqIndex: 10,
          serviceType: "TIRE_TRACK",
          priority: "HIGH",
          status: "IN_PROGRESS",
          title: "Dump Truck Rear Axles Heavy Mining Tires & Air Brake Pad Replacement",
          description: "Replacement of 4 worn Bridgestone 325/95R24 rear drive axle tires and WABCO air brake linings inspection.",
          scheduledDate: new Date(Date.now() - 1 * 86400000),
          meterHours: 85200,
          technicianName: "Kamal Uddin",
          workshopVendor: "Juffali Commercial Vehicles Workshop",
          partsCost: 9200,
          laborCost: 1500,
          sparePartsUsed: "4x Bridgestone L325 325/95R24 Heavy Tubeless Tires, Mercedes-Benz Actros Rear Brake Pad Kit",
          notes: "Wheel hub alignment and brake drum turning completed. Mounting tires today.",
          vendorInvoiceNo: "JUF-TIRE-2026-104",
          setEquipmentMaintenance: true
        },
        {
          eqIndex: 15,
          serviceType: "PREVENTATIVE",
          priority: "LOW",
          status: "SCHEDULED",
          title: "250-Hour Power Generator Routine PM & AVR Voltage Stability Check",
          description: "Routine generator alternator insulation resistance check (Megger test), fuel tank water drain, and battery load testing.",
          scheduledDate: new Date(Date.now() + 4 * 86400000),
          meterHours: 1250,
          technicianName: "Salem Ba-Wazir",
          workshopVendor: "Atlas Copco Mobile Service",
          partsCost: 650,
          laborCost: 800,
          sparePartsUsed: "Pre-allocated: Atlas Copco Fuel Filter & Coolant Top-Up (10L)",
          notes: "Pre-scheduled maintenance on generator serving Riyadh Metro compound.",
          setEquipmentMaintenance: false
        },
        {
          eqIndex: 12,
          serviceType: "HYDRAULIC",
          priority: "MEDIUM",
          status: "SCHEDULED",
          title: "Telescopic Boom Lift Basket Leveling Valve & Emergency Lowering Test",
          description: "Bi-monthly safety inspection of platform tilt sensors, joystick calibration, and emergency aux battery lowering pump.",
          scheduledDate: new Date(Date.now() + 2 * 86400000),
          meterHours: 1840,
          technicianName: "Fahad Al-Harbi",
          workshopVendor: "Fleet Internal Workshop",
          partsCost: 400,
          laborCost: 600,
          sparePartsUsed: "Aux pump solenoid contactor, 5L Hydraulic Fluid",
          notes: "Safety check mandated prior to next facade scaffolding deployment.",
          setEquipmentMaintenance: false
        }
      ];

      for (let i = 0; i < sampleMaintenanceData.length; i++) {
        const item = sampleMaintenanceData[i];
        const eq = equipmentList[item.eqIndex % equipmentList.length];
        if (!eq) continue;

        const code = `MWO-${year}-${String(1001 + i).padStart(6, '0')}`;
        const totalCost = item.partsCost + item.laborCost;

        await prisma.equipmentMaintenance.create({
          data: {
            code,
            equipmentId: eq.id,
            serviceType: item.serviceType,
            priority: item.priority,
            status: item.status,
            title: item.title,
            description: item.description,
            scheduledDate: item.scheduledDate,
            completedDate: item.completedDate || null,
            meterHours: item.meterHours,
            technicianName: item.technicianName,
            workshopVendor: item.workshopVendor,
            partsCost: item.partsCost,
            laborCost: item.laborCost,
            totalCost,
            sparePartsUsed: item.sparePartsUsed,
            notes: item.notes,
            vendorInvoiceNo: item.vendorInvoiceNo || null
          }
        });

        if (item.setEquipmentMaintenance) {
          await prisma.equipment.update({
            where: { id: eq.id },
            data: { status: "MAINTENANCE" }
          });
        }
      }
    } catch (err) {
      console.error("Failed to auto-seed equipment maintenance:", err);
    }
  }

  router.get("/maintenance", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view maintenance records." });
    }

    try {
      await ensureMaintenanceSeeded();

      const { status, equipmentId, serviceType, priority } = req.query;
      const where: any = {};
      if (status && typeof status === 'string' && status !== 'ALL') where.status = status;
      if (equipmentId && typeof equipmentId === 'string' && equipmentId !== 'ALL') where.equipmentId = equipmentId;
      if (serviceType && typeof serviceType === 'string' && serviceType !== 'ALL') where.serviceType = serviceType;
      if (priority && typeof priority === 'string' && priority !== 'ALL') where.priority = priority;

      const records = await prisma.equipmentMaintenance.findMany({
        where,
        include: { equipment: true },
        orderBy: { scheduledDate: "desc" }
      });

      const formatted = records.map(r => ({
        id: r.id,
        code: r.code,
        equipmentId: r.equipmentId,
        equipmentName: r.equipment?.name || "Equipment",
        equipmentCode: r.equipment?.code || "",
        equipmentType: r.equipment?.type || "Machinery",
        serviceType: r.serviceType,
        priority: r.priority,
        status: r.status,
        title: r.title,
        description: r.description,
        scheduledDate: r.scheduledDate ? r.scheduledDate.toISOString().split('T')[0] : "",
        completedDate: r.completedDate ? r.completedDate.toISOString().split('T')[0] : null,
        meterHours: r.meterHours,
        technicianName: r.technicianName,
        workshopVendor: r.workshopVendor,
        partsCost: r.partsCost,
        laborCost: r.laborCost,
        totalCost: r.totalCost,
        sparePartsUsed: r.sparePartsUsed,
        notes: r.notes,
        vendorInvoiceNo: r.vendorInvoiceNo,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString()
      }));

      res.json(maskEntity(formatted, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to load maintenance records" });
    }
  });

  router.get("/maintenance/stats", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view maintenance stats." });
    }

    try {
      await ensureMaintenanceSeeded();

      const activeWorkOrders = await prisma.equipmentMaintenance.count({
        where: { status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] } }
      });

      const inWorkshopCount = await prisma.equipment.count({
        where: { status: "MAINTENANCE" }
      });

      const criticalBreakdowns = await prisma.equipmentMaintenance.count({
        where: {
          priority: "CRITICAL",
          status: { notIn: ["COMPLETED", "CANCELLED"] }
        }
      });

      const allRecords = await prisma.equipmentMaintenance.findMany({
        select: { totalCost: true, partsCost: true, laborCost: true, status: true, completedDate: true }
      });

      const totalMaintenanceSpend = Number(
        allRecords.reduce((acc, curr) => {
          const directTotal = Number(curr.totalCost) || 0;
          const componentTotal = (Number(curr.partsCost) || 0) + (Number(curr.laborCost) || 0);
          const effectiveCost = directTotal > 0 ? directTotal : componentTotal;
          return acc + effectiveCost;
        }, 0).toFixed(2)
      );

      const now = new Date();
      const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      const completedThisMonth = allRecords.filter(r => 
        r.status === "COMPLETED" && r.completedDate && new Date(r.completedDate) >= firstDayOfMonth
      ).length;

      // Overdue scheduled work orders
      const overduePMSchedules = await prisma.equipmentMaintenance.count({
        where: {
          status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] },
          scheduledDate: { lt: new Date() }
        }
      });

      res.json(maskEntity({
        activeWorkOrders,
        inWorkshopCount,
        overduePMSchedules,
        totalMaintenanceSpend,
        criticalBreakdowns,
        completedThisMonth
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to load maintenance stats" });
    }
  });

  router.get("/maintenance/schedules", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view PM schedules." });
    }

    try {
      const equipmentList = await prisma.equipment.findMany({
        include: {
          maintenances: {
            orderBy: { scheduledDate: "desc" },
            take: 3
          }
        },
        orderBy: { name: "asc" }
      });

      const now = new Date();
      const schedules = equipmentList.map((eq, idx) => {
        const lastMaint = eq.maintenances[0];
        const isCrane = eq.type.toLowerCase().includes("crane");
        const isManlift = eq.type.toLowerCase().includes("lift") || eq.type.toLowerCase().includes("boom");
        const isTruck = eq.type.toLowerCase().includes("truck") || eq.type.toLowerCase().includes("tanker") || eq.type.toLowerCase().includes("tipper");

        let taskTitle = "250-Hour Lube & Engine Filter Service";
        let intervalType: 'HOURS' | 'CALENDAR' | 'SAFETY_CERT' = "HOURS";
        let intervalValue = 250;
        let daysOffset = ((idx * 7) % 60) - 15; // simulated schedule spacing

        if (isCrane) {
          taskTitle = "Aramco / TUV 6-Month Crane Load Test & Third-Party Safety Certification";
          intervalType = "SAFETY_CERT";
          intervalValue = 180;
          daysOffset = ((idx * 11) % 75) - 10;
        } else if (isManlift) {
          taskTitle = "Annual Hydraulic System & Aerial Platform Tilt Safety Inspection";
          intervalType = "SAFETY_CERT";
          intervalValue = 365;
          daysOffset = ((idx * 9) % 50) - 8;
        } else if (isTruck) {
          taskTitle = "Commercial Vehicle Heavy Axle, Brake Drum & Tire Wear Inspection";
          intervalType = "CALENDAR";
          intervalValue = 90;
          daysOffset = ((idx * 13) % 45) - 5;
        }

        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + daysOffset);

        const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        let status: 'DUE_SOON' | 'OVERDUE' | 'GOOD' = 'GOOD';
        if (daysUntilDue < 0) status = 'OVERDUE';
        else if (daysUntilDue <= 14) status = 'DUE_SOON';

        return {
          id: `SCH-${eq.id.slice(0, 8)}-${idx}`,
          equipmentId: eq.id,
          equipmentName: eq.name,
          equipmentCode: eq.code,
          equipmentType: eq.type,
          taskTitle,
          intervalType,
          intervalValue,
          lastServiceDate: lastMaint ? lastMaint.scheduledDate.toISOString().split('T')[0] : null,
          nextDueDate: dueDate.toISOString().split('T')[0],
          status,
          daysUntilDue
        };
      });

      // Sort by urgency: OVERDUE first, then DUE_SOON, then GOOD
      schedules.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

      res.json(schedules);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to generate PM schedules" });
    }
  });

  router.post("/maintenance", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot create maintenance work orders." });
    }

    try {
      const {
        equipmentId,
        serviceType,
        priority,
        status,
        title,
        description,
        scheduledDate,
        meterHours,
        technicianName,
        workshopVendor,
        partsCost,
        laborCost,
        sparePartsUsed,
        notes,
        vendorInvoiceNo,
        updateEquipmentStatus
      } = req.body;

      if (!equipmentId || !title || !scheduledDate) {
        return res.status(400).json({ error: "Missing required fields: equipmentId, title, scheduledDate" });
      }

      const year = new Date().getFullYear();
      const count = await prisma.equipmentMaintenance.count();
      const code = req.body.code || `MWO-${year}-${String(count + 1001).padStart(6, '0')}`;

      const pCost = parseFloat(partsCost) || 0;
      const lCost = parseFloat(laborCost) || 0;
      const totalCost = pCost + lCost;

      const record = await prisma.equipmentMaintenance.create({
        data: {
          code,
          equipmentId,
          serviceType: serviceType || "PREVENTATIVE",
          priority: priority || "MEDIUM",
          status: status || "SCHEDULED",
          title,
          description: description || null,
          scheduledDate: new Date(scheduledDate),
          meterHours: meterHours ? parseFloat(meterHours) : null,
          technicianName: technicianName || null,
          workshopVendor: workshopVendor || null,
          partsCost: pCost,
          laborCost: lCost,
          totalCost,
          sparePartsUsed: sparePartsUsed || null,
          notes: notes || null,
          vendorInvoiceNo: vendorInvoiceNo || null
        },
        include: { equipment: true }
      });

      // Update equipment status if requested or if work order is active/in progress (never when created COMPLETED/CANCELLED)
      if (
        !["COMPLETED", "CANCELLED"].includes(record.status) &&
        (updateEquipmentStatus || record.status === "IN_PROGRESS" || record.priority === "CRITICAL")
      ) {
        await prisma.equipment.update({
          where: { id: equipmentId },
          data: { status: "MAINTENANCE" }
        });
      }

      await logAudit(
        "CREATE",
        "EquipmentMaintenance",
        record.id,
        `Created maintenance work order ${record.code} (${record.title}) for equipment ${record.equipment?.name}`,
        role
      );

      res.status(201).json(record);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create maintenance work order" });
    }
  });

  router.put("/maintenance/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "edit")) {
      return res.status(403).json({ error: "Access denied: Role cannot update maintenance work orders." });
    }

    try {
      const existing = await prisma.equipmentMaintenance.findUnique({
        where: { id: req.params.id },
        include: { equipment: true }
      });

      if (!existing) {
        return res.status(404).json({ error: "Maintenance record not found" });
      }

      if (req.body.status && !checkTransition("EquipmentMaintenance", existing.status, req.body.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }

      const dataToUpdate: any = {};
      if (req.body.title !== undefined) dataToUpdate.title = req.body.title;
      if (req.body.description !== undefined) dataToUpdate.description = req.body.description;
      if (req.body.serviceType !== undefined) dataToUpdate.serviceType = req.body.serviceType;
      if (req.body.priority !== undefined) dataToUpdate.priority = req.body.priority;
      if (req.body.status !== undefined) dataToUpdate.status = req.body.status;
      if (req.body.scheduledDate !== undefined) dataToUpdate.scheduledDate = new Date(req.body.scheduledDate);
      if (req.body.completedDate !== undefined) {
        dataToUpdate.completedDate = req.body.completedDate ? new Date(req.body.completedDate) : null;
      } else if (req.body.status === "COMPLETED" && !existing.completedDate) {
        dataToUpdate.completedDate = new Date();
      }
      if (req.body.meterHours !== undefined) dataToUpdate.meterHours = req.body.meterHours ? parseFloat(req.body.meterHours) : null;
      if (req.body.technicianName !== undefined) dataToUpdate.technicianName = req.body.technicianName;
      if (req.body.workshopVendor !== undefined) dataToUpdate.workshopVendor = req.body.workshopVendor;
      if (req.body.sparePartsUsed !== undefined) dataToUpdate.sparePartsUsed = req.body.sparePartsUsed;
      if (req.body.notes !== undefined) dataToUpdate.notes = req.body.notes;
      if (req.body.vendorInvoiceNo !== undefined) dataToUpdate.vendorInvoiceNo = req.body.vendorInvoiceNo;

      const pCost = req.body.partsCost !== undefined ? parseFloat(req.body.partsCost) : existing.partsCost;
      const lCost = req.body.laborCost !== undefined ? parseFloat(req.body.laborCost) : existing.laborCost;
      dataToUpdate.partsCost = pCost;
      dataToUpdate.laborCost = lCost;
      dataToUpdate.totalCost = req.body.totalCost !== undefined 
        ? parseFloat(req.body.totalCost) 
        : (req.body.cost !== undefined ? parseFloat(req.body.cost) : (pCost + lCost));

      const updated = await prisma.equipmentMaintenance.update({
        where: { id: req.params.id },
        data: dataToUpdate,
        include: { equipment: true }
      });

      // Synchronize Equipment Status based on maintenance workflow
      if (req.body.status === "COMPLETED" || req.body.status === "CANCELLED") {
        // Check if there are other active maintenance orders on this machine
        const otherActive = await prisma.equipmentMaintenance.count({
          where: {
            equipmentId: existing.equipmentId,
            id: { not: existing.id },
            status: { in: ["IN_PROGRESS", "WAITING_PARTS"] }
          }
        });

        if (otherActive === 0) {
          // Check if machine is currently assigned
          const activeAssignment = await prisma.equipmentAssignment.findFirst({
            where: {
              equipmentId: existing.equipmentId,
              status: "ACTIVE"
            }
          });

          await prisma.equipment.update({
            where: { id: existing.equipmentId },
            data: { status: activeAssignment ? "ASSIGNED" : "AVAILABLE" }
          });
        }
      } else if (req.body.status === "IN_PROGRESS" || req.body.status === "WAITING_PARTS") {
        await prisma.equipment.update({
          where: { id: existing.equipmentId },
          data: { status: "MAINTENANCE" }
        });
      }

      await logAudit(
        "UPDATE",
        "EquipmentMaintenance",
        updated.id,
        `Updated maintenance order ${updated.code} status to ${updated.status}`,
        role
      );

      res.json(updated);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update maintenance record" });
    }
  });

  router.delete("/maintenance/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "fleet", "edit")) {
      return res.status(403).json({ error: "Access denied: Role cannot delete maintenance work orders." });
    }

    try {
      const record = await prisma.equipmentMaintenance.findUnique({
        where: { id: req.params.id }
      });
      if (!record) return res.status(404).json({ error: "Record not found" });

      await prisma.equipmentMaintenance.delete({
        where: { id: req.params.id }
      });

      // Restore equipment status if no other active maintenance orders remain
      const otherActiveMaint = await prisma.equipmentMaintenance.count({
        where: { equipmentId: record.equipmentId, status: { in: ["IN_PROGRESS", "WAITING_PARTS"] } }
      });
      if (otherActiveMaint === 0) {
        const activeAssign = await prisma.equipmentAssignment.findFirst({
          where: { equipmentId: record.equipmentId, status: { in: ["ACTIVE", "Active"] } }
        });
        await prisma.equipment.update({
          where: { id: record.equipmentId },
          data: { status: activeAssign ? "ASSIGNED" : "AVAILABLE" }
        });
      }

      await logAudit(
        "DELETE",
        "EquipmentMaintenance",
        record.id,
        `Deleted maintenance record ${record.code}`,
        role
      );

      res.json({ message: "Maintenance record deleted successfully" });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to delete maintenance record" });
    }
  });

  // Update equipment asset master record (placed after static subroutes to avoid path shadowing)
  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "fleet", "edit")) {
      return res.status(403).json({ error: "Access denied: Role cannot edit fleet equipment." });
    }
    try {
      const existing = await prisma.equipment.findUnique({ where: { id: req.params.id } });
      if (!existing) {
        return res.status(404).json({ error: "Equipment asset not found" });
      }

      const data: Record<string, any> = {};
      if (req.body.name !== undefined && String(req.body.name).trim()) {
        data.name = String(req.body.name).trim();
      }
      if (req.body.type !== undefined && String(req.body.type).trim()) {
        data.type = String(req.body.type).trim();
      }
      if (req.body.dailyRate !== undefined && req.body.dailyRate !== "") {
        const parsedRate = parseFloat(req.body.dailyRate);
        if (Number.isNaN(parsedRate) || parsedRate < 0) {
          return res.status(400).json({ error: "dailyRate must be a non-negative number." });
        }
        data.dailyRate = parsedRate;
      }
      if (req.body.status !== undefined) {
        const normalizedStatus = String(req.body.status).trim().toUpperCase();
        if (!["AVAILABLE", "ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(normalizedStatus)) {
          return res.status(400).json({ error: `Invalid equipment status: ${req.body.status}` });
        }
        data.status = normalizedStatus;
      }

      const updated = await prisma.equipment.update({
        where: { id: existing.id },
        data,
      });

      await logAudit(
        "UPDATE",
        "Equipment",
        updated.id,
        `Updated heavy equipment ${updated.name} (${updated.code})`,
        user || role
      );

      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update fleet equipment" });
    }
  });

export default router;

