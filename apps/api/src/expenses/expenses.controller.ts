import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  RequireActiveOrg,
  Session,
  type UserSession,
} from "@thallesp/nestjs-better-auth";
import type { Response } from "express";
import { ExpenseCategoriesService } from "./expense-categories.service";
import { ExpensesService } from "./expenses.service";
import { UploadsService } from "../uploads/uploads.service";
import { ExpensePaymentSourcesService } from "./expense-payment-sources.service";

@Controller("v1/expense-payment-sources")
@RequireActiveOrg()
export class ExpensePaymentSourcesController {
  constructor(private readonly service: ExpensePaymentSourcesService) {}
  private orgId(session: UserSession) {
    const id = session.session.activeOrganizationId;
    if (!id) throw new Error("Active organization is required");
    return id;
  }
  @Get() list(@Session() session: UserSession) { return this.service.list(this.orgId(session)); }
  @Post() create(@Session() session: UserSession, @Body() body: { name: string; lastFour?: string }) { return this.service.create(this.orgId(session), body); }
  @Patch(":id") update(@Session() session: UserSession, @Param("id") id: string, @Body() body: { name: string; lastFour?: string }) { return this.service.update(this.orgId(session), id, body); }
  @Delete(":id") remove(@Session() session: UserSession, @Param("id") id: string) { return this.service.remove(this.orgId(session), id); }
}

@Controller("v1/expense-categories")
@RequireActiveOrg()
export class ExpenseCategoriesController {
  constructor(
    private readonly expenseCategoriesService: ExpenseCategoriesService,
  ) {}

  private orgId(session: UserSession) {
    const organizationId = session.session.activeOrganizationId;
    if (!organizationId) {
      throw new Error("Active organization is required");
    }
    return organizationId;
  }

  @Get()
  list(
    @Session() session: UserSession,
    @Query("search") search?: string,
    @Query("page") page?: string,
    @Query("perPage") perPage?: string,
  ) {
    return this.expenseCategoriesService.list(this.orgId(session), {
      search,
      page: page ? Number(page) : undefined,
      perPage: perPage ? Number(perPage) : undefined,
    });
  }

  @Post("seed-default")
  seedDefaults(@Session() session: UserSession) {
    return this.expenseCategoriesService.seedDefaults(this.orgId(session));
  }

  @Post()
  create(@Session() session: UserSession, @Body() body: { name: string }) {
    return this.expenseCategoriesService.create(this.orgId(session), body.name);
  }

  @Patch(":id")
  update(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Body() body: { name: string },
  ) {
    return this.expenseCategoriesService.update(
      this.orgId(session),
      id,
      body.name,
    );
  }

  @Delete(":id")
  archive(@Session() session: UserSession, @Param("id") id: string) {
    return this.expenseCategoriesService.archive(this.orgId(session), id);
  }
}

@Controller("v1/expenses")
@RequireActiveOrg()
export class ExpensesController {
  constructor(
    private readonly expensesService: ExpensesService,
    private readonly uploadsService: UploadsService,
  ) {}

  private orgId(session: UserSession) {
    const organizationId = session.session.activeOrganizationId;
    if (!organizationId) {
      throw new Error("Active organization is required");
    }
    return organizationId;
  }

  @Get()
  list(@Session() session: UserSession) {
    return this.expensesService.list(this.orgId(session));
  }

  @Get("receipts")
  listReceipts(@Session() session: UserSession) {
    return this.expensesService.listReceipts(this.orgId(session));
  }

  @Get("receipts/file/:recordType/:id")
  async serveCentralReceipt(
    @Session() session: UserSession,
    @Param("recordType") recordType: string,
    @Param("id") id: string,
    @Query("download") download: string | undefined,
    @Res() res: Response,
  ) {
    const organizationId = this.orgId(session);
    const { stream, contentType, downloadName } =
      await this.expensesService.getCentralReceiptFile(
        organizationId,
        recordType,
        id,
      );

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (download === "1" || download === "true") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${downloadName.replace(/"/g, "")}"`,
      );
    }
    stream.pipe(res);
  }

  @Post("receipts/export-zip")
  async exportReceiptsZip(
    @Session() session: UserSession,
    @Body() body: { ids: string[] },
    @Res() res: Response,
  ) {
    const buffer = await this.expensesService.exportReceiptsZip(
      this.orgId(session),
      body?.ids ?? [],
    );
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="receipts-${today}.zip"`,
    );
    res.setHeader("Content-Length", String(buffer.length));
    res.send(buffer);
  }

  @Get(":id")
  getById(@Session() session: UserSession, @Param("id") id: string) {
    return this.expensesService.getById(this.orgId(session), id);
  }

  @Post()
  create(
    @Session() session: UserSession,
    @Body()
    body: {
      amount: number;
      expenseDate: string;
      description: string;
      paymentMethod: string;
      reference?: string;
      bankAccountId?: string;
      paymentSourceId?: string;
      categoryId?: string;
      noReceiptReason?: string;
    },
  ) {
    return this.expensesService.create(
      this.orgId(session),
      session.user.id,
      body,
    );
  }

  @Patch(":id")
  update(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Body()
    body: {
      amount?: number;
      expenseDate?: string;
      description?: string;
      paymentMethod?: string;
      reference?: string | null;
      bankAccountId?: string | null;
      paymentSourceId?: string | null;
      categoryId?: string | null;
      noReceiptReason?: string | null;
    },
  ) {
    return this.expensesService.update(this.orgId(session), id, body);
  }

  @Delete(":id")
  remove(@Session() session: UserSession, @Param("id") id: string) {
    return this.expensesService.remove(this.orgId(session), id);
  }

  @Post(":id/receipt")
  @UseInterceptors(
    FileInterceptor("receipt", { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  uploadReceipt(
    @Session() session: UserSession,
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.expensesService.uploadReceipt(
      this.orgId(session),
      id,
      file,
    );
  }

  @Get(":id/receipt")
  async serveReceipt(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const organizationId = this.orgId(session);
    const relativePath = await this.expensesService.getReceiptPath(
      organizationId,
      id,
    );
    const { stream, contentType } =
      await this.uploadsService.getExpenseReceiptStream(
        organizationId,
        relativePath,
      );

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.pipe(res);
  }
}
