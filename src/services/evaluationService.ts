import axiosInstance from '@/config/axiosInstance';
import { ApiError, axiosErrorToApiError } from '@/types/errors';
import {
  EvaluationAdminChangePayload,
  EvaluationLockPayload,
  EvaluationMinusPoint,
  EvaluationQuestionPayload,
  EvaluationRow,
  EvaluationSubmissionPayload,
} from '@/types/evaluation/evaluation.types';
import { toEvaluationMinusPoint, toEvaluationRow } from '@/types/evaluation/evaluation.mapper';

const BASE_EMPLOYEE = '/api/employee';
const BASE_MINUS_POINT = '/api/EvaluationMinusPoint';
// The minus point endpoints need a valid (not expired) login token
const SESSION_EXPIRED = 'Your login session has expired. Please log out and log in again.';

class EvaluationService {
  /**
   * GET /api/employee/getmonthlyevaluationsummary?employeeId={id}&evalYear={y}&evalMonth={m}
   * The API answers 404 when the employee has no questions yet; that is an empty list, not an error
   * (no toast - the page shows its own "No evaluation for this user" message).
   */
  async getMonthlySummary(
    employeeId: number,
    evalYear: number,
    evalMonth: number
  ): Promise<EvaluationRow[]> {
    try {
      const response = await axiosInstance.get<any[]>(
        `${BASE_EMPLOYEE}/getmonthlyevaluationsummary`,
        { params: { employeeId, evalYear, evalMonth } }
      );
      return Array.isArray(response.data) ? response.data.map(toEvaluationRow) : [];
    } catch (error) {
      // The shared axios instance already converts errors to ApiError (with .status)
      const status = (error as any)?.status ?? (error as any)?.response?.status;
      if (status === 404) return [];
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * GET /api/Dashborad/GetTaem (the API route really is spelled "GetTaem")
   * Same employee list the old Angular Evaluation screen used.
   */
  async getTeamList(): Promise<{ id: number; name: string }[]> {
    try {
      const response = await axiosInstance.get<any[]>('/api/Dashborad/GetTaem');
      return (Array.isArray(response.data) ? response.data : [])
        .map((e: any) => ({
          id: Number(e.id ?? e.ID ?? 0),
          name: e.name ?? e.Name ?? '',
        }))
        .filter((e) => e.id > 0);
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * POST /api/employee/addmonthlyevaluationsubmission
   * Saves a batch of weekly answers (insert when id = 0, update otherwise).
   */
  async saveSubmissions(data: EvaluationSubmissionPayload[]): Promise<any> {
    try {
      const response = await axiosInstance.post<any>(
        `${BASE_EMPLOYEE}/addmonthlyevaluationsubmission`,
        data
      );
      return response.data;
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * POST /api/employee/lockevaluation
   */
  async saveLock(data: EvaluationLockPayload): Promise<any> {
    try {
      const response = await axiosInstance.post<any>(`${BASE_EMPLOYEE}/lockevaluation`, data);
      return response.data;
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * POST /api/employee/addeditevaluationquestion
   */
  async addEditQuestion(data: EvaluationQuestionPayload): Promise<any> {
    try {
      const response = await axiosInstance.post<any>(
        `${BASE_EMPLOYEE}/addeditevaluationquestion`,
        data
      );
      return response.data;
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * POST /api/employee/toggleevaluationquestionstatus/{id}
   */
  async toggleQuestionStatus(id: number): Promise<any> {
    try {
      const response = await axiosInstance.post<any>(
        `${BASE_EMPLOYEE}/toggleevaluationquestionstatus/${id}`
      );
      return response.data;
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * DELETE /api/employee/deleteevaluationquestion/{id}
   */
  async deleteQuestion(id: number): Promise<any> {
    try {
      const response = await axiosInstance.delete<any>(
        `${BASE_EMPLOYEE}/deleteevaluationquestion/${id}`
      );
      return response.data ?? true;
    } catch (error) {
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * GET /api/EvaluationMinusPoint/monthly?employeeId={id}&evalYear={y}&evalMonth={m}
   * Active minus points of the employee for the month (empty list when none).
   */
  async getMonthlyMinusPoints(
    employeeId: number,
    evalYear: number,
    evalMonth: number
  ): Promise<EvaluationMinusPoint[]> {
    try {
      const response = await axiosInstance.get<any[]>(`${BASE_MINUS_POINT}/monthly`, {
        params: { employeeId, evalYear, evalMonth },
      });
      return Array.isArray(response.data) ? response.data.map(toEvaluationMinusPoint) : [];
    } catch (error) {
      const err = error as any;
      if (err?.status === 401) {
        throw new ApiError(SESSION_EXPIRED, 401, err.statusText, err.data, error);
      }
      throw axiosErrorToApiError(error);
    }
  }

  /**
   * POST /api/EvaluationMinusPoint/savechanges (admin only)
   * Admin uncheck (with or without a -1 minus point) and re-check of penalised points, in one transaction.
   */
  async saveAdminChanges(data: EvaluationAdminChangePayload[]): Promise<any> {
    try {
      const response = await axiosInstance.post<any>(`${BASE_MINUS_POINT}/savechanges`, data);
      return response.data;
    } catch (error) {
      // Keep the API's { result } message (e.g. "This evaluation point is no longer checked...")
      const err = error as any;
      if (err?.status === 401) {
        throw new ApiError(SESSION_EXPIRED, 401, err.statusText, err.data, error);
      }
      if (typeof err?.data?.result === 'string' && err.data.result.trim()) {
        throw new ApiError(err.data.result, err.status, err.statusText, err.data, error);
      }
      throw axiosErrorToApiError(error);
    }
  }
}

export const evaluationService = new EvaluationService();
export default evaluationService;
