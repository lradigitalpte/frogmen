import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import {
  RequireActiveOrg,
  Session,
  type UserSession,
} from "@thallesp/nestjs-better-auth";
import { WarrantiesService } from "./warranties.service";
import type {
  ConfirmWarrantyDeliveryDto,
  CreateWarrantyDto,
  ListWarrantiesQuery,
  SearchSalesQuery,
  SetSalesLinesWarrantyDto,
  UpdateWarrantyDto,
  VoidWarrantyDto,
} from "./dto/warranty.dto";

@Controller("v1/warranties")
@RequireActiveOrg()
export class WarrantiesController {
  constructor(private readonly warrantiesService: WarrantiesService) {}

  private orgId(session: UserSession) {
    const organizationId = session.session.activeOrganizationId;

    if (!organizationId) {
      throw new Error("Active organization is required");
    }

    return organizationId;
  }

  @Get("search-sales")
  searchSales(
    @Session() session: UserSession,
    @Query() query: SearchSalesQuery,
  ) {
    return this.warrantiesService.searchSales(this.orgId(session), {
      search: query.search,
      page: query.page ? Number(query.page) : undefined,
      perPage: query.perPage ? Number(query.perPage) : undefined,
    });
  }

  @Get()
  list(@Session() session: UserSession, @Query() query: ListWarrantiesQuery) {
    return this.warrantiesService.list(this.orgId(session), {
      search: query.search,
      status: query.status,
      productId: query.productId,
      productUnitId: query.productUnitId,
      invoiceId: query.invoiceId,
      expiringSoon:
        query.expiringSoon === "true" || query.expiringSoon === true,
      sort: query.sort,
      page: query.page ? Number(query.page) : undefined,
      perPage: query.perPage ? Number(query.perPage) : undefined,
    });
  }

  /** Warranty on confirmed order lines; warranties already issued for them follow. */
  @Patch("sales-lines")
  setSalesLinesWarranty(
    @Session() session: UserSession,
    @Body() body: SetSalesLinesWarrantyDto,
  ) {
    return this.warrantiesService.setSalesLinesWarranty(this.orgId(session), body);
  }

  @Get(":id")
  getById(@Session() session: UserSession, @Param("id") id: string) {
    return this.warrantiesService.getById(this.orgId(session), id);
  }

  @Post()
  create(@Session() session: UserSession, @Body() body: CreateWarrantyDto) {
    return this.warrantiesService.createManual(this.orgId(session), body);
  }

  @Patch(":id")
  update(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Body() body: UpdateWarrantyDto,
  ) {
    return this.warrantiesService.update(this.orgId(session), id, body);
  }

  @Post(":id/void")
  voidWarranty(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Body() body: VoidWarrantyDto,
  ) {
    return this.warrantiesService.voidRegistration(this.orgId(session), id, body);
  }

  @Post(":id/restore")
  restore(@Session() session: UserSession, @Param("id") id: string) {
    return this.warrantiesService.restore(this.orgId(session), id);
  }

  @Post(":id/confirm-delivery")
  confirmDelivery(
    @Session() session: UserSession,
    @Param("id") id: string,
    @Body() body: ConfirmWarrantyDeliveryDto,
  ) {
    return this.warrantiesService.confirmDelivery(
      this.orgId(session),
      id,
      body,
    );
  }
}
