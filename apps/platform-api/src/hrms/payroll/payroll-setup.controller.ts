import {
  BadRequestException,Body,ConflictException,Controller,Get,Inject,Param,
  ParseUUIDPipe,Patch,Post,Put,Query,Req,UseGuards,
} from "@nestjs/common";
import type {FastifyRequest} from "fastify";
import { z } from "zod";
import {AuthGuard} from "../../auth/auth.guard.js";
import {RequireModule,RequireModuleGuard,RequirePermission,RequirePermissionGuard,SubscriptionStateGuard} from "../../security/authorization.js";
import type {CoreUser} from "../core/core.service.js";
import {
  employeePayStructureSchema,payComponentCreateSchema,payComponentUpdateSchema,payGroupCreateSchema,
  payGroupUpdateSchema,salaryStructureCreateSchema,salaryStructureImportSchema,salaryStructureListSchema,
  salaryStructurePreviewSchema,statutoryContributionRuleEffectiveSchema,statutoryContributionRuleListSchema,statutoryContributionRuleSchema,
} from "./payroll.schema.js";
import {PayrollSetupService} from "./payroll-setup.service.js";
import {SalaryStructuresService} from "./salary-structures.service.js";
import {StatutoryContributionsService} from "./statutory-contributions.service.js";
import {PayrollConfigurationService} from "./payroll-configuration.service.js";

type Request=FastifyRequest&{user:CoreUser};
const invalid=()=>new BadRequestException("Review the pay group or component details and try again.");
const invalidComponent=(error:z.ZodError)=>{
  const percentage=error.issues.find(issue=>issue.path[0]==="percentage");
  return percentage?new BadRequestException(percentage.message):invalid();
};
const invalidSalary=()=>new BadRequestException("Review the company, grade, dates, component lines, and formulas.");
function mapPostgresError(error:unknown):never{
  const code=(error as {code?:string})?.code;
  if(code==="23505")throw new ConflictException("A pay group or component with this code already exists.");
  if(code==="23503"||code==="23514")throw new ConflictException("A pay group or component value is not valid.");
  if(code==="42501")throw new ConflictException("This payroll setup change could not pass workspace security checks.");
  throw error;
}
function mapSalaryError(error:unknown):never{
  const code=(error as {code?:string})?.code;
  if(code==="42P01"||code==="42703")throw new ConflictException("The salary structure request references a table or column missing from this workspace database.");
  if(code==="23505")throw new ConflictException("A salary structure with this code or effective period already exists.");
  if(code==="23503"||code==="23514")throw new ConflictException("A company, grade, component, or salary assignment is no longer valid.");
  if(code==="42501")throw new ConflictException("This salary structure change could not pass workspace security checks.");
  if(code==="22007"||code==="22008"||code==="22P02")throw new BadRequestException("Check the salary structure dates and amounts.");
  throw error;
}
const invalidContribution=()=>new BadRequestException("Review the contribution type, rates, wage ceiling, and effective dates.");
function mapContributionError(error:unknown):never{
  const code=(error as {code?:string})?.code;
  if(code==="42P01"||code==="42703")throw new ConflictException("PF and ESI setup needs its workspace database migration applied.");
  if(code==="23505"||code==="23P01")throw new ConflictException("An active contribution rule already covers part of this effective period.");
  if(code==="23503"||code==="23514"||code==="42501")throw new ConflictException("This contribution rule could not pass workspace security checks.");
  if(code==="22007"||code==="22008"||code==="22P02"||code==="22003")throw invalidContribution();
  throw error;
}

@Controller("hrms/payroll/setup")
@RequireModule("payroll")
@RequirePermission("hrms.payroll.setup")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class PayrollSetupController{
  constructor(
    @Inject(PayrollSetupService) private readonly service:PayrollSetupService,
    @Inject(SalaryStructuresService) private readonly salaryStructures:SalaryStructuresService,
    @Inject(StatutoryContributionsService) private readonly statutoryContributions:StatutoryContributionsService,
    @Inject(PayrollConfigurationService) private readonly payrollConfiguration:PayrollConfigurationService,
  ){}

  @Get("pay-groups") groups(@Req() request:Request){return this.service.groups(request.user);}

  @Post("pay-groups")
  createGroup(@Req() request:Request,@Body() body:unknown){
    const parsed=payGroupCreateSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.service.createGroup(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("pay-groups/:id")
  updateGroup(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=payGroupUpdateSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.service.updateGroup(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("pay-groups/:id/archive")
  archiveGroup(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.archiveGroup(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("pay-groups/:id/restore")
  restoreGroup(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.restoreGroup(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Get("components") components(@Req() request:Request){return this.service.components(request.user);}

  @Get("salary-master-options")
  salaryMasterOptions(@Req() request:Request){return this.payrollConfiguration.salaryMasterOptions(request.user);}

  @Get("statutory-rule-sets")
  statutoryRuleSets(@Req() request:Request,@Query() query:unknown){
    const parsed=z.object({
      date:z.string().date(),
      state_code:z.string().regex(/^[A-Z]{2,3}$/).optional(),
    }).strict().safeParse(query);
    if(!parsed.success)throw invalidContribution();
    return this.payrollConfiguration.publishedStatutoryRuleSets(
      request.user,parsed.data.date,parsed.data.state_code,
    );
  }

  @Post("components")
  createComponent(@Req() request:Request,@Body() body:unknown){
    const parsed=payComponentCreateSchema.safeParse(body);if(!parsed.success)throw invalidComponent(parsed.error);
    return this.service.createComponent(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("components/:id")
  updateComponent(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=payComponentUpdateSchema.safeParse(body);if(!parsed.success)throw invalidComponent(parsed.error);
    return this.service.updateComponent(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("components/:id/archive")
  archiveComponent(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.archiveComponent(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("components/:id/restore")
  restoreComponent(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.restoreComponent(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Get("statutory-contributions")
  statutoryContributionList(@Req() request:Request,@Query() query:unknown){
    const parsed=statutoryContributionRuleListSchema.safeParse(query);
    if(!parsed.success)throw invalidContribution();
    return this.statutoryContributions.list(request.user,parsed.data.contribution_type).catch(mapContributionError);
  }

  @Get("statutory-contributions/effective")
  statutoryContributionEffective(@Req() request:Request,@Query() query:unknown){
    const parsed=statutoryContributionRuleEffectiveSchema.safeParse(query);
    if(!parsed.success)throw invalidContribution();
    return this.statutoryContributions.effective(request.user,parsed.data.contribution_type,parsed.data.date)
      .catch(mapContributionError);
  }

  @Post("statutory-contributions")
  createStatutoryContribution(@Req() request:Request,@Body() body:unknown){
    const parsed=statutoryContributionRuleSchema.safeParse(body);
    if(!parsed.success)throw invalidContribution();
    return this.statutoryContributions.create(request.user,parsed.data).catch(mapContributionError);
  }

  @Put("statutory-contributions/:id")
  updateStatutoryContribution(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=statutoryContributionRuleSchema.safeParse(body);
    if(!parsed.success)throw invalidContribution();
    return this.statutoryContributions.update(request.user,id,parsed.data).catch(mapContributionError);
  }

  @Post("statutory-contributions/:id/deactivate")
  deactivateStatutoryContribution(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.statutoryContributions.deactivate(request.user,id).catch(mapContributionError);
  }

  @Get("statutory-contributions/:id/audit")
  statutoryContributionAudit(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.statutoryContributions.audit(request.user,id).catch(mapContributionError);
  }

  @Get("salary-structures")
  salaryStructureList(@Req() request:Request,@Query() query:unknown){
    const parsed=salaryStructureListSchema.safeParse(query);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.list(request.user,parsed.data.company_id).catch(mapSalaryError);
  }

  @Get("salary-structures/export")
  exportSalaryStructures(@Req() request:Request,@Query() query:unknown){
    const parsed=salaryStructureListSchema.safeParse(query);
    if(!parsed.success||!parsed.data.company_id)throw invalidSalary();
    return this.salaryStructures.exportCsv(request.user,parsed.data.company_id).catch(mapSalaryError);
  }

  @Post("salary-structures/import/preview")
  previewSalaryStructureImport(@Req() request:Request,@Body() body:unknown){
    const parsed=salaryStructureImportSchema.safeParse(body);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.previewImport(request.user,parsed.data).catch(mapSalaryError);
  }

  @Post("salary-structures/import/commit")
  commitSalaryStructureImport(@Req() request:Request,@Body() body:unknown){
    const parsed=salaryStructureImportSchema.safeParse(body);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.commitImport(request.user,parsed.data).catch(mapSalaryError);
  }

  @Post("salary-structures")
  createSalaryStructure(@Req() request:Request,@Body() body:unknown){
    const parsed=salaryStructureCreateSchema.safeParse(body);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.create(request.user,parsed.data).catch(mapSalaryError);
  }

  @Get("salary-structures/:id")
  getSalaryStructure(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.salaryStructures.get(request.user,id).catch(mapSalaryError);
  }

  @Get("salary-structures/:id/audit")
  salaryStructureAudit(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.salaryStructures.audit(request.user,id).catch(mapSalaryError);
  }

  @Patch("salary-structures/:id")
  updateSalaryStructure(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=salaryStructureCreateSchema.safeParse(body);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.update(request.user,id,parsed.data).catch(mapSalaryError);
  }

  @Post("salary-structures/preview")
  salaryStructurePreview(@Req() request:Request,@Body() body:unknown){
    const parsed=salaryStructurePreviewSchema.safeParse(body);if(!parsed.success)throw invalidSalary();
    return this.salaryStructures.preview(request.user,parsed.data).catch(mapSalaryError);
  }

  @Get("employees/:id/pay-structure")
  employeePayStructure(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.salaryStructures.getEmployeePayStructure(request.user,id).catch(mapSalaryError);
  }

  @Put("employees/:id/pay-structure")
  updateEmployeePayStructure(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=employeePayStructureSchema.safeParse(body);if(!parsed.success)throw new BadRequestException("Choose a valid pay group and salary structure.");
    return this.salaryStructures.updateEmployeePayStructure(request.user,id,parsed.data).catch(mapSalaryError);
  }
}
