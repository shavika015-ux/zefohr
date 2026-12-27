import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "../core/core.service.js";
import {
  employeePayrollAdjustmentSchema,
  payrollEntrySchema,
  payrollBatchProcessSchema,
  payrollEntryPreviewQuerySchema,
  payrollReviewSchema,
  payrollRunReversalSchema,
  payrollRunCreateSchema,
  payrollRunListSchema,
} from "./payroll.schema.js";
import { PayrollService } from "./payroll.service.js";
import { TaxDeclarationsService } from "./tax-declarations.service.js";
import { taxDeclarationReviewSchema, taxDeclarationSaveSchema } from "./tax-declarations.schema.js";
import { validateEmployeeDocumentUpload } from "../core/employee-document-validation.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the payroll details and try again.");
const taxInvalid = () => new BadRequestException("Review the tax declaration details and try again.");
const encodeHeaderFilename = (fileName: string) =>
  encodeURIComponent(fileName).replace(/['()*]/g,(character)=>`%${character.charCodeAt(0).toString(16).toUpperCase()}`);

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("A payroll run or employee entry already exists for this period.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A selected employee, period or payroll value is not valid.");
  }
  if (code === "42501") throw new ConflictException("This payroll action could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/payroll")
@RequireModule("payroll")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class PayrollController {
  constructor(
    @Inject(PayrollService) private readonly service: PayrollService,
    @Inject(TaxDeclarationsService) private readonly taxDeclarations: TaxDeclarationsService,
  ) {}

  @Get("my/periods")
  @RequirePermission("hrms.payroll.self_view")
  @AllowDuringReadOnly()
  myStatementPeriods(@Req() request:Request) {
    return this.service.myStatementPeriods(request.user,request.ip);
  }

  @Get("my/:runId/payslip")
  @RequirePermission("hrms.payroll.self_view")
  @AllowDuringReadOnly()
  async downloadMyPayslip(
    @Req() request:Request,
    @Param("runId",ParseUUIDPipe) runId:string,
    @Res() reply:FastifyReply,
  ) {
    const payslip=await this.service.myPayslipPdf(request.user,runId,request.ip);
    const filename=`zefohr-payslip-${payslip.period_start.slice(0,7)}`;
    return reply
      .type("application/pdf")
      .header("Content-Disposition",`attachment; filename="${filename}.pdf"`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(payslip.bytes);
  }

  @Get("my")
  @RequirePermission("hrms.payroll.self_view")
  @AllowDuringReadOnly()
  myStatements(@Req() request:Request){
    return this.service.myStatements(request.user,request.ip);
  }

  @Get("my/tax-declarations")
  @RequirePermission("hrms.payroll.self_view")
  @AllowDuringReadOnly()
  myTaxDeclarations(@Req() request:Request) {
    return this.taxDeclarations.myDeclarations(request.user);
  }

  @Post("my/tax-declarations")
  @RequirePermission("hrms.payroll.self_view")
  async saveMyTaxDeclaration(@Req() request:Request,@Body() body:unknown) {
    const parsed=taxDeclarationSaveSchema.safeParse(body);
    if(!parsed.success){
      const problem=parsed.error.issues.find((issue)=>issue.code==="custom")?.message;
      throw problem?new BadRequestException(problem):taxInvalid();
    }
    try{return await this.taxDeclarations.saveMyDeclaration(request.user,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Post("my/tax-declarations/:id/documents")
  @RequirePermission("hrms.payroll.self_view")
  async uploadMyTaxDocument(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const upload=validateEmployeeDocumentUpload(
      body,
      typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:undefined,
      typeof request.headers["x-file-media-type"]==="string"?request.headers["x-file-media-type"]:undefined,
    );
    try{return await this.taxDeclarations.uploadMyDocument(request.user,id,upload,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Get("my/tax-declarations/:id/documents/:documentId/content")
  @RequirePermission("hrms.payroll.self_view")
  @AllowDuringReadOnly()
  async myTaxDocumentContent(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("documentId",ParseUUIDPipe) documentId:string,
    @Res() reply:FastifyReply,
  ) {
    const document=await this.taxDeclarations.myDocumentContent(request.user,id,documentId,request.ip);
    return reply.type(document.media_type)
      .header("Content-Disposition",`inline; filename*=UTF-8''${encodeHeaderFilename(document.file_name)}`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(document.bytes);
  }

  @Delete("my/tax-declarations/:id/documents/:documentId")
  @RequirePermission("hrms.payroll.self_view")
  removeMyTaxDocument(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("documentId",ParseUUIDPipe) documentId:string,
  ) {
    return this.taxDeclarations.removeMyDocument(request.user,id,documentId,request.ip);
  }

  @Get("tax-declarations/review")
  @RequirePermission("hrms.payroll.setup")
  @AllowDuringReadOnly()
  reviewQueue(@Req() request:Request) {
    return this.taxDeclarations.reviewQueue(request.user);
  }

  @Patch("tax-declarations/:id/review")
  @RequirePermission("hrms.payroll.setup")
  async reviewTaxDeclaration(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const parsed=taxDeclarationReviewSchema.safeParse(body);
    if(!parsed.success)throw taxInvalid();
    try{return await this.taxDeclarations.review(request.user,id,parsed.data,request.ip);}
    catch(error){return mapPostgresError(error);}
  }

  @Get("tax-declarations/:declarationId/documents/:documentId/content")
  @RequirePermission("hrms.payroll.setup")
  @AllowDuringReadOnly()
  async reviewTaxDocumentContent(
    @Req() request:Request,
    @Param("declarationId",ParseUUIDPipe) declarationId:string,
    @Param("documentId",ParseUUIDPipe) documentId:string,
    @Res() reply:FastifyReply,
  ) {
    const document=await this.taxDeclarations.reviewDocumentContent(request.user,declarationId,documentId,request.ip);
    return reply.type(document.media_type)
      .header("Content-Disposition",`inline; filename*=UTF-8''${encodeHeaderFilename(document.file_name)}`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(document.bytes);
  }

  @Get("salary-details")
  @RequirePermission("hrms.payroll.salary_details")
  @AllowDuringReadOnly()
  salaryDetails(@Req() request:Request) {
    return this.service.salaryDetails(request.user,request.ip);
  }

  @Get("runs")
  @RequirePermission("hrms.payroll.view")
  @AllowDuringReadOnly()
  runs(@Req() request: Request, @Query() query: unknown) {
    const parsed = payrollRunListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.runs(request.user, parsed.data);
  }

  @Post("runs")
  @RequirePermission("hrms.payroll.create")
  createRun(@Req() request: Request, @Body() body: unknown) {
    const parsed = payrollRunCreateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createRun(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Get("runs/:id")
  @RequirePermission("hrms.payroll.view")
  @AllowDuringReadOnly()
  run(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.run(request.user, id);
  }

  @Get("runs/:id/entry-preview")
  @RequirePermission("hrms.payroll.edit")
  @AllowDuringReadOnly()
  entryPreview(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Query() query:unknown,
  ){
    const parsed=payrollEntryPreviewQuerySchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.previewEntry(request.user,id,parsed.data.employee_id,request.ip)
      .catch(mapPostgresError);
  }

  @Get("runs/:id/batch-preview")
  @RequirePermission("hrms.payroll.edit")
  @AllowDuringReadOnly()
  payrollBatchPreview(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.payrollBatchPreview(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("runs/:id/process")
  @RequirePermission("hrms.payroll.edit")
  processPayrollBatch(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ){
    const parsed=payrollBatchProcessSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.processPayrollBatch(request.user,id,parsed.data,request.ip)
      .catch(mapPostgresError);
  }

  @Post("runs/:id/adjustments")
  @RequirePermission("hrms.payroll.edit")
  addPayrollAdjustment(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ){
    const parsed=employeePayrollAdjustmentSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.addPayrollAdjustment(request.user,id,parsed.data,request.ip)
      .catch(mapPostgresError);
  }

  @Patch("runs/:id/adjustments/:adjustmentId")
  @RequirePermission("hrms.payroll.edit")
  updatePayrollAdjustment(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("adjustmentId",ParseUUIDPipe) adjustmentId:string,
    @Body() body:unknown,
  ){
    const parsed=employeePayrollAdjustmentSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updatePayrollAdjustment(request.user,id,adjustmentId,parsed.data,request.ip)
      .catch(mapPostgresError);
  }

  @Delete("runs/:id/adjustments/:adjustmentId")
  @RequirePermission("hrms.payroll.edit")
  voidPayrollAdjustment(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Param("adjustmentId",ParseUUIDPipe) adjustmentId:string,
  ){
    return this.service.voidPayrollAdjustment(request.user,id,adjustmentId,request.ip)
      .catch(mapPostgresError);
  }

  @Get("runs/:id/statement")
  @RequirePermission("hrms.payroll.salary_details")
  @AllowDuringReadOnly()
  async statement(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Res() reply:FastifyReply,
  ){
    const result=await this.service.exportLockedStatement(request.user,id,request.ip);
    const month=result.period_start.slice(0,7);
    return reply
      .header("Content-Type","text/csv; charset=utf-8")
      .header("Content-Disposition",`attachment; filename="zefohr-payroll-${month}-statement.csv"`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(result.csv);
  }

  @Post("runs/:id/entries")
  @RequirePermission("hrms.payroll.edit")
  addEntry(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = payrollEntrySchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.addEntry(request.user, id, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Patch("runs/:id/entries/:entryId")
  @RequirePermission("hrms.payroll.edit")
  updateEntry(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("entryId", ParseUUIDPipe) entryId: string,
    @Body() body: unknown,
  ) {
    const parsed = payrollEntrySchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateEntry(request.user, id, entryId, parsed.data, request.ip)
      .catch(mapPostgresError);
  }

  @Post("runs/:id/submit")
  @RequirePermission("hrms.payroll.submit")
  submit(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.submit(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("runs/:id/review")
  @RequirePermission("hrms.payroll.approve")
  review(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = payrollReviewSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.review(request.user, id, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Post("runs/:id/lock")
  @RequirePermission("hrms.payroll.lock")
  lock(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.lock(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("runs/:id/reverse")
  @RequirePermission("hrms.payroll.lock")
  reverseLockedRun(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = payrollRunReversalSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.reverseLockedRun(request.user, id, parsed.data, request.ip)
      .catch(mapPostgresError);
  }
}
