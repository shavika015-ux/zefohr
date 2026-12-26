import { AdminDashboardService } from "./admin-dashboard.service.js";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { FastifyReply } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import { CoreService, type CoreUser } from "./core.service.js";
import { DepartmentExtensionsService } from "./department-extensions.service.js";
import { DesignationExtensionsService } from "./designation-extensions.service.js";
import { LocationExtensionsService } from "./location-extensions.service.js";
import { ReportingRelationshipsService } from "./reporting-relationships.service.js";
import { EmployeeDetailSectionsService } from "./employee-detail-sections.service.js";
import { CoreImportsService, parseCoreImportKind, type CoreImportFormat } from "./core-imports.service.js";
import { CompanySetupImportService } from "./company-setup-import.service.js";
import { employeeDetailSectionKeys, parseEmployeeDetailSection } from "./employee-detail-sections.schema.js";
import { validateEmployeeDocumentUpload } from "./employee-document-validation.js";
import {
  departmentCreateSchema,
  departmentUpdateSchema,
  designationCreateSchema,
  designationUpdateSchema,
  employeeCreateSchema,
  employeeHistoryCreateSchema,
  employeeListSchema,
  employeeUpdateSchema,
  locationCreateSchema,
  locationUpdateSchema,
  locationListSchema,
  locationCataloguePreviewSchema,
  locationCatalogueCommitSchema,
  reportingRelationshipCreateSchema,
  reportingRelationshipUpdateSchema,
  reportingRelationshipListSchema,
  reportingRelationshipOptionsSchema,
  departmentListSchema,
  departmentHierarchySchema,
  departmentOptionsSchema,
  designationCatalogueCommitSchema,
  designationCatalogueEntryCreateSchema,
  designationCataloguePreviewSchema,
  designationListSchema,
  designationReferenceOptionsSchema,
  onboardingTaskCreateSchema,
  onboardingTaskListSchema,
  onboardingTaskStatusSchema,
  onboardingTaskUpdateSchema,
  offboardingCaseCreateSchema,
  offboardingCaseListSchema,
  offboardingTaskCreateSchema,
  offboardingTaskUpdateSchema,
} from "./core.schema.js";

type CoreRequest = FastifyRequest & { user: CoreUser & { email:string } };

const invalid = () => new BadRequestException("Review the submitted HR details and try again.");
const encodeHeaderFilename = (fileName:string) =>
  encodeURIComponent(fileName).replace(/[!'()*]/g,(character)=>`%${character.charCodeAt(0).toString(16).toUpperCase()}`);

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("That code, name or email is already in use in this workspace.");
  if (code === "23503" || code === "23514") throw new ConflictException("A selected organisation, reporting or employment value is not valid.");
  if (code === "42501") throw new ConflictException("This record could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/core")
@RequireModule("hrms_core")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class CoreController {
  constructor(@Inject(CoreService) private readonly service:CoreService,
    @Inject(DepartmentExtensionsService) private readonly departmentExtensions:DepartmentExtensionsService,
    @Inject(DesignationExtensionsService) private readonly designationExtensions:DesignationExtensionsService,
    @Inject(LocationExtensionsService) private readonly locationExtensions:LocationExtensionsService,
    @Inject(ReportingRelationshipsService) private readonly reportingRelationships:ReportingRelationshipsService,
    @Inject(EmployeeDetailSectionsService) private readonly employeeDetails:EmployeeDetailSectionsService,
    @Inject(CoreImportsService) private readonly imports:CoreImportsService,
    @Inject(CompanySetupImportService) private readonly companySetupImport:CompanySetupImportService,
    @Inject(AdminDashboardService) private readonly adminDashboard:AdminDashboardService) {}

  @Get("admin-dashboard")
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  adminDashboardSummary(@Req() request:CoreRequest) {
    return this.adminDashboard.summary(request.user);
  }

  @Get("imports/company-setup/company-data")
  @RequirePermission("hrms.employees.view")
  @AllowDuringReadOnly()
  async companySetupExistingData(@Req() request:CoreRequest,@Query("company_id",ParseUUIDPipe) companyId:string,@Res() reply:FastifyReply) {
    const file=await this.companySetupImport.existingDataWorkbook(request.user,companyId);
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename*=UTF-8''${encodeHeaderFilename(file.name)}`)
      .header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff").send(file.bytes);
  }

  @Get("imports/company-setup/template")
  @RequirePermission("hrms.masters.import")
  @AllowDuringReadOnly()
  async companySetupTemplate(@Res() reply:FastifyReply) {
    const file=await this.companySetupImport.template();
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename="${file.name}"`).header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff").send(file.bytes);
  }

  @Post("imports/company-setup/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  companySetupPreview(@Req() request:CoreRequest,@Body() body:unknown) {
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    return this.companySetupImport.preview(body,fileName??"",request.user);
  }

  @Post("imports/company-setup/commit")
  @RequirePermission("hrms.masters.import")
  companySetupCommit(@Req() request:CoreRequest,@Body() body:unknown) {
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    const digest=typeof request.headers["x-import-digest"]==="string"?request.headers["x-import-digest"]:undefined;
    return this.companySetupImport.commit(body,fileName??"",digest,request.user,request.ip);
  }

  @Get("imports/masters/:kind/template")
  @RequirePermission("hrms.masters.import")
  @AllowDuringReadOnly()
  async masterImportTemplate(@Param("kind") kind:string,@Query("format") format:string="csv",@Res() reply:FastifyReply) {
    if(format!=="csv"&&format!=="xlsx")throw new BadRequestException("Choose CSV or XLSX.");
    const entity=parseCoreImportKind(kind);
    if(entity==="employees")throw new BadRequestException("Employee files use the employee import flow.");
    const file=await this.imports.template(entity,format as CoreImportFormat);
    return reply.type(format==="csv"?"text/csv; charset=utf-8":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename="${file.name}"`).header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff").send(file.bytes);
  }

  @Get("imports/masters/:kind/fields")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  masterImportFields(@Param("kind") kind:string) {
    const entity=parseCoreImportKind(kind);
    if(entity==="employees")throw new BadRequestException("Employee files use the employee import flow.");
    return this.imports.metadata(entity);
  }

  @Post("imports/masters/:kind/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  masterImportPreview(@Req() request:CoreRequest,@Param("kind") kind:string,@Body() body:unknown) {
    const entity=parseCoreImportKind(kind);
    if(entity==="employees")throw new BadRequestException("Employee files use the employee import flow.");
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    return this.imports.preview(entity,body,fileName??"");
  }

  @Post("imports/masters/:kind/commit")
  @RequirePermission("hrms.masters.import")
  masterImportCommit(@Req() request:CoreRequest,@Param("kind") kind:string,@Body() body:unknown) {
    const entity=parseCoreImportKind(kind);
    if(entity==="employees")throw new BadRequestException("Employee files use the employee import flow.");
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    const digest=typeof request.headers["x-import-digest"]==="string"?request.headers["x-import-digest"]:undefined;
    return this.imports.commit(entity,body,fileName??"",digest,request.user,request.ip);
  }

  @Get("imports/employees/template")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  async employeeImportTemplate(@Query("format") format:string="csv",@Res() reply:FastifyReply) {
    if(format!=="csv"&&format!=="xlsx")throw new BadRequestException("Choose CSV or XLSX.");
    const file=await this.imports.template("employees",format as CoreImportFormat);
    return reply.type(format==="csv"?"text/csv; charset=utf-8":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename="${file.name}"`).header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff").send(file.bytes);
  }

  @Get("imports/employees/fields")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  employeeImportFields() {
    return this.imports.metadata("employees");
  }

  @Post("imports/employees/preview")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  employeeImportPreview(@Req() request:CoreRequest,@Body() body:unknown) {
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    return this.imports.preview("employees",body,fileName??"");
  }

  @Post("imports/employees/commit")
  @RequirePermission("hrms.employees.create")
  employeeImportCommit(@Req() request:CoreRequest,@Body() body:unknown) {
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined;
    const digest=typeof request.headers["x-import-digest"]==="string"?request.headers["x-import-digest"]:undefined;
    return this.imports.commit("employees",body,fileName??"",digest,request.user,request.ip);
  }

  @Get("departments/extensions/meta")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  departmentExtensionsMeta(@Req() request:CoreRequest){return this.departmentExtensions.meta(request.user);}

  @Get("departments/hierarchy")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  departmentHierarchy(@Req() request:CoreRequest,@Query() query:unknown){
    const parsed=departmentHierarchySchema.safeParse(query);if(!parsed.success)throw invalid();
    return this.departmentExtensions.hierarchy(request.user,parsed.data.include_archived,parsed.data.company_id);
  }

  @Get("department-options")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  departmentOptions(@Req() request:CoreRequest,@Query() query:unknown){
    const parsed=departmentOptionsSchema.safeParse(query);if(!parsed.success)throw invalid();
    return this.departmentExtensions.options(request.user,parsed.data.kind,parsed.data.company_id,parsed.data.search,parsed.data.cursor,parsed.data.limit);
  }

  @Get("designations/extensions/meta")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  designationExtensionsMeta(@Req() request:CoreRequest){return this.designationExtensions.meta(request.user);}

  @Get("designation-reference-options")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  designationReferenceOptions(@Req() request:CoreRequest,@Query() query:unknown){
    const parsed=designationReferenceOptionsSchema.safeParse(query);if(!parsed.success)throw invalid();
    return this.designationExtensions.options(request.user,parsed.data);
  }

  @Post("designation-catalogue/entries")
  @RequirePermission("hrms.masters.create")
  addDesignationCatalogueEntry(@Req() request:CoreRequest,@Body() body:unknown){
    const parsed=designationCatalogueEntryCreateSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.designationExtensions.addCatalogueEntry(request.user,parsed.data);
  }

  @Post("designation-catalogue/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  designationCataloguePreview(@Req() request:CoreRequest,@Body() body:unknown){
    const parsed=designationCataloguePreviewSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.designationExtensions.preview(request.user,parsed.data);
  }

  @Post("designation-catalogue/commit")
  @RequirePermission("hrms.masters.import")
  designationCatalogueCommit(@Req() request:CoreRequest,@Body() body:unknown){
    const parsed=designationCatalogueCommitSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.designationExtensions.commit(request.user,parsed.data);
  }

  @Post("department-catalogue/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  departmentCataloguePreview(@Req() request:CoreRequest,@Body() body:unknown){
    if(!body||typeof body!=="object"||Array.isArray(body)||typeof (body as Record<string,unknown>).company_id!=="string")
      throw invalid();
    const input=body as Record<string,unknown>;
    if(Object.keys(input).some(key=>!["company_id","selected_codes","excluded_cost_center_codes"].includes(key))||
      (input.selected_codes!==undefined&&(!Array.isArray(input.selected_codes)||!input.selected_codes.length||input.selected_codes.some(code=>typeof code!=="string")))||
      (input.excluded_cost_center_codes!==undefined&&(!Array.isArray(input.excluded_cost_center_codes)||input.excluded_cost_center_codes.some(code=>typeof code!=="string"))))
      throw invalid();
    const company=input.company_id as string;
    if(!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(company))throw invalid();
    return this.departmentExtensions.preview(request.user,company,input.selected_codes as string[]|undefined,input.excluded_cost_center_codes as string[]|undefined);
  }

  @Get("department-catalogue/options")
  @RequirePermission("hrms.masters.view")
  departmentCatalogueOptions(@Req() request:CoreRequest){
    return this.departmentExtensions.catalogue(request.user);
  }

  @Post("department-catalogue/commit")
  @RequirePermission("hrms.masters.import")
  departmentCatalogueCommit(@Req() request:CoreRequest,@Body() body:unknown){
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(key=>!["company_id","digest","selected_codes","excluded_cost_center_codes"].includes(key)))
      throw invalid();
    const input=body as Record<string,unknown>;
    if((Object.keys(input).length!==3&&Object.keys(input).length!==4)||typeof input.company_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(input.company_id)||
      typeof input.digest!=="string"||!Array.isArray(input.selected_codes)||!input.selected_codes.length||input.selected_codes.some(code=>typeof code!=="string")||
      (input.excluded_cost_center_codes!==undefined&&(!Array.isArray(input.excluded_cost_center_codes)||input.excluded_cost_center_codes.some(code=>typeof code!=="string"))))
      throw invalid();
    return this.departmentExtensions.commit(request.user,input.company_id,input.digest,input.selected_codes as string[],input.excluded_cost_center_codes as string[]|undefined);
  }

  @Get("summary")
  @RequirePermission("hrms.employees.view")
  @AllowDuringReadOnly()
  summary(@Req() request:CoreRequest) {
    return this.service.summary(request.user);
  }

  @Get("dashboard")
  @RequirePermission("hrms.employees.view")
  @AllowDuringReadOnly()
  dashboard(@Req() request:CoreRequest) {
    return this.service.dashboardOverview(request.user);
  }

  @Get("departments")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  departments(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=departmentListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.departments(request.user,parsed.data);
  }

  @Get("designations")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  designations(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=designationListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.designations(request.user,parsed.data);
  }

  @Post("designations")
  @RequirePermission("hrms.masters.create")
  async createDesignation(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=designationCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.createDesignation(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Patch("designations/:id")
  @RequirePermission("hrms.masters.edit")
  async updateDesignation(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown) {
    const parsed=designationUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.updateDesignation(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Get("locations")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  locations(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=locationListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.locationExtensions.locations(request.user,parsed.data);
  }

  @Get("locations/extensions/meta")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  locationExtensionsMeta(@Req() request:CoreRequest) {
    return this.locationExtensions.meta(request.user);
  }

  @Get("locations/global-geography/:kind")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  globalLocationGeography(
    @Req() request:CoreRequest,@Param("kind") kind:string,
    @Query("country_code") countryCode?:string,@Query("state_name") stateName?:string,
  ){
    return this.locationExtensions.globalGeography(request.user,kind,countryCode,stateName);
  }

  @Post("location-catalogue/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  locationCataloguePreview(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=locationCataloguePreviewSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.locationExtensions.preview(request.user,parsed.data);
  }

  @Post("location-catalogue/commit")
  @RequirePermission("hrms.masters.import")
  locationCatalogueCommit(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=locationCatalogueCommitSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.locationExtensions.commit(request.user,parsed.data);
  }

  @Get("reporting-relationships/options")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  reportingRelationshipOptions(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=reportingRelationshipOptionsSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.reportingRelationships.options(request.user,parsed.data.company_id,parsed.data.search,parsed.data.cursor,parsed.data.limit);
  }

  @Get("reporting-relationships")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  reportingRelationshipList(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=reportingRelationshipListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.reportingRelationships.list(request.user,parsed.data);
  }

  @Post("reporting-relationships")
  @RequirePermission("hrms.masters.create")
  async reportingRelationshipCreate(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=reportingRelationshipCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.reportingRelationships.create(request.user,parsed.data);}
    catch(error){return mapPostgresError(error);}
  }

  @Patch("reporting-relationships/:id")
  @RequirePermission("hrms.masters.edit")
  async reportingRelationshipUpdate(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown) {
    const parsed=reportingRelationshipUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.reportingRelationships.update(request.user,id,parsed.data);}
    catch(error){return mapPostgresError(error);}
  }

  @Post("locations")
  @RequirePermission("hrms.masters.create")
  async createLocation(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=locationCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.locationExtensions.create(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Patch("locations/:id")
  @RequirePermission("hrms.masters.edit")
  async updateLocation(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown) {
    const parsed=locationUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.locationExtensions.update(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Post("departments")
  @RequirePermission("hrms.masters.create")
  async createDepartment(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=departmentCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.createDepartment(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Patch("departments/:id")
  @RequirePermission("hrms.masters.edit")
  async updateDepartment(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown) {
    const parsed=departmentUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.updateDepartment(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Delete("departments/:id")
  @RequirePermission("hrms.masters.deactivate")
  async deleteDepartment(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string) {
    try{return await this.service.deleteDepartment(request.user,id,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Get("employees")
  @RequirePermission("hrms.employees.view")
  @AllowDuringReadOnly()
  employees(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=employeeListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.employees(request.user,parsed.data);
  }

  @Post("employees")
  @RequirePermission("hrms.employees.create")
  async createEmployee(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=employeeCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.createEmployee(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Get("employees/me")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  myProfile(@Req() request:CoreRequest){
    return this.service.myProfile(request.user);
  }

  @Get("employees/me/letters")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  myLetters(@Req() request:CoreRequest) {
    return this.service.myLetters(request.user);
  }

  @Get("employees/me/documents")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  myDocuments(@Req() request:CoreRequest) {
    return this.service.myDocuments(request.user);
  }

  @Get("employees/me/documents/:documentId/content")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  async myDocumentContent(
    @Req() request:CoreRequest,
    @Param("documentId",ParseUUIDPipe) documentId:string,
    @Res() reply:FastifyReply,
  ) {
    const document=await this.service.myDocumentContent(request.user,documentId,request.ip);
    return reply
      .type(document.media_type)
      .header("Content-Disposition",`inline; filename*=UTF-8''${encodeHeaderFilename(document.file_name)}`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(document.bytes);
  }

  @Get("employees/me/letters/:documentId/content")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  async myLetterContent(
    @Req() request:CoreRequest,
    @Param("documentId",ParseUUIDPipe) documentId:string,
    @Res() reply:FastifyReply,
  ) {
    const document=await this.service.myLetterContent(request.user,documentId,request.ip);
    return reply
      .type(document.media_type)
      .header("Content-Disposition",`inline; filename*=UTF-8''${encodeHeaderFilename(document.file_name)}`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(document.bytes);
  }

  @Get("employees/:id")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  employeeProfile(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string) {
    return this.service.employeeProfile(request.user,id);
  }

  @Get("employees/:id/details/:section")
  @RequirePermission("hrms.employee_details.view")
  @AllowDuringReadOnly()
  employeeDetailSection(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Param("section") section:string) {
    if(!employeeDetailSectionKeys.includes(section as (typeof employeeDetailSectionKeys)[number]))throw invalid();
    return this.employeeDetails.get(request.user,id,section as (typeof employeeDetailSectionKeys)[number]);
  }

  @Put("employees/:id/details/:section")
  @RequirePermission("hrms.employee_details.edit")
  updateEmployeeDetailSection(
    @Req() request:CoreRequest,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("section") section:string,
    @Body() body:unknown,
  ) {
    const parsed=parseEmployeeDetailSection(section,body);
    if(!parsed||!parsed.success)throw invalid();
    return this.employeeDetails.update(request.user,id,section as (typeof employeeDetailSectionKeys)[number],parsed.data,request.ip);
  }

  @Get("employees/:id/documents")
  @RequirePermission("hrms.documents.view")
  @AllowDuringReadOnly()
  employeeDocuments(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string) {
    return this.service.employeeDocuments(request.user,id);
  }

  @Post("employees/:id/documents")
  @RequirePermission("hrms.documents.upload")
  async uploadEmployeeDocument(
    @Req() request:CoreRequest,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const upload=validateEmployeeDocumentUpload(
      body,
      typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined,
      typeof request.headers["x-file-media-type"]==="string"?request.headers["x-file-media-type"]:undefined,
    );
    const documentTypeId=typeof request.headers["x-document-type-id"]==="string"
      ?request.headers["x-document-type-id"]:undefined;
    return this.service.addEmployeeDocument(request.user,id,documentTypeId,upload,request.ip);
  }

  @Delete("employees/:id/documents/:documentId")
  @RequirePermission("hrms.documents.delete")
  deleteEmployeeDocument(
    @Req() request:CoreRequest,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("documentId",ParseUUIDPipe) documentId:string,
  ) {
    return this.service.deleteEmployeeDocument(request.user,id,documentId,request.ip);
  }

  @Get("employees/:id/documents/:documentId/content")
  @RequirePermission("hrms.documents.view")
  @AllowDuringReadOnly()
  async employeeDocumentContent(
    @Req() request:CoreRequest,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("documentId",ParseUUIDPipe) documentId:string,
    @Res() reply:FastifyReply,
  ) {
    const document=await this.service.employeeDocumentContent(request.user,id,documentId,request.ip);
    return reply
      .type(document.media_type)
      .header("Content-Disposition",`inline; filename*=UTF-8''${encodeHeaderFilename(document.file_name)}`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(document.bytes);
  }

  @Get("onboarding/tasks")
  @RequirePermission("hrms.onboarding.view")
  @AllowDuringReadOnly()
  onboardingTasks(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=onboardingTaskListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.onboardingTasks(request.user,parsed.data);
  }

  @Get("onboarding/summary")
  @RequirePermission("hrms.onboarding.view")
  @AllowDuringReadOnly()
  onboardingDashboardSummary(@Req() request:CoreRequest) {
    return this.service.onboardingDashboardSummary(request.user);
  }

  @Post("onboarding/tasks")
  @RequirePermission("hrms.onboarding.manage")
  async createOnboardingTask(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=onboardingTaskCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.createOnboardingTask(request.user,parsed.data,request.ip);
  }

  @Patch("onboarding/tasks/:taskId")
  @RequirePermission("hrms.onboarding.manage")
  async updateOnboardingTask(
    @Req() request:CoreRequest,
    @Param("taskId",ParseUUIDPipe) taskId:string,
    @Body() body:unknown,
  ) {
    const parsed=onboardingTaskUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateOnboardingTask(request.user,taskId,parsed.data,request.ip);
  }

  @Get("onboarding/my-tasks")
  @RequirePermission("hrms.onboarding.view")
  @AllowDuringReadOnly()
  myOnboardingTasks(@Req() request:CoreRequest) {
    return this.service.myOnboardingTasks(request.user);
  }

  @Get("offboarding/cases")
  @RequirePermission("hrms.offboarding.view")
  @AllowDuringReadOnly()
  offboardingCases(@Req() request:CoreRequest,@Query() query:unknown) {
    const parsed=offboardingCaseListSchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.offboardingCases(request.user,parsed.data);
  }

  @Post("offboarding/cases")
  @RequirePermission("hrms.offboarding.manage")
  async createOffboardingCase(@Req() request:CoreRequest,@Body() body:unknown) {
    const parsed=offboardingCaseCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.createOffboardingCase(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Post("offboarding/cases/:caseId/tasks")
  @RequirePermission("hrms.offboarding.manage")
  async addOffboardingTask(
    @Req() request:CoreRequest,
    @Param("caseId",ParseUUIDPipe) caseId:string,
    @Body() body:unknown,
  ) {
    const parsed=offboardingTaskCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.addOffboardingTask(request.user,caseId,parsed.data,request.ip);
  }

  @Patch("offboarding/cases/:caseId/tasks/:taskId")
  @RequirePermission("hrms.offboarding.manage")
  async updateOffboardingTask(
    @Req() request:CoreRequest,
    @Param("caseId",ParseUUIDPipe) caseId:string,
    @Param("taskId",ParseUUIDPipe) taskId:string,
    @Body() body:unknown,
  ) {
    const parsed=offboardingTaskUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateOffboardingTask(request.user,caseId,taskId,parsed.data,request.ip);
  }

  @Post("offboarding/cases/:caseId/complete")
  @RequirePermission("hrms.offboarding.manage")
  completeOffboardingCase(@Req() request:CoreRequest,@Param("caseId",ParseUUIDPipe) caseId:string) {
    return this.service.completeOffboardingCase(request.user,caseId,request.ip);
  }

  @Post("offboarding/cases/:caseId/cancel")
  @RequirePermission("hrms.offboarding.manage")
  cancelOffboardingCase(@Req() request:CoreRequest,@Param("caseId",ParseUUIDPipe) caseId:string) {
    return this.service.cancelOffboardingCase(request.user,caseId,request.ip);
  }

  @Patch("onboarding/my-tasks/:taskId")
  @RequirePermission("hrms.onboarding.view")
  async updateMyOnboardingTask(
    @Req() request:CoreRequest,
    @Param("taskId",ParseUUIDPipe) taskId:string,
    @Body() body:unknown,
  ) {
    const parsed=onboardingTaskStatusSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateMyOnboardingTask(request.user,taskId,parsed.data,request.ip);
  }

  @Post("employees/:id/history")
  @RequirePermission("hrms.employee_details.edit")
  async addEmployeeHistory(
    @Req() request:CoreRequest,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const parsed=employeeHistoryCreateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.addEmployeeHistory(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Patch("employees/:id")
  @RequirePermission("hrms.employees.edit")
  async updateEmployee(@Req() request:CoreRequest,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown) {
    const parsed=employeeUpdateSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    try{return await this.service.updateEmployee(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }
}
