// This file was auto-generated. Do not edit.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      capsules: {
        Row: {
          archived_at: string | null
          created_at: string
          creation_body_hash: string | null
          creation_key_hash: string | null
          creation_slot: number
          id: string
          opened_at: string | null
          organizer_id: string
          prompt: string
          snapshot_version: number | null
          status: string
          title: string
          updated_at: string
          version: number
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          creation_body_hash?: string | null
          creation_key_hash?: string | null
          creation_slot: number
          id?: string
          opened_at?: string | null
          organizer_id: string
          prompt: string
          snapshot_version?: number | null
          status?: string
          title: string
          updated_at?: string
          version?: number
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          creation_body_hash?: string | null
          creation_key_hash?: string | null
          creation_slot?: number
          id?: string
          opened_at?: string | null
          organizer_id?: string
          prompt?: string
          snapshot_version?: number | null
          status?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "capsules_organizer_membership_fk"
            columns: ["id", "organizer_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
        ]
      }
      cleanup_tasks: {
        Row: {
          attempts: number
          claim_token: string | null
          completed_at: string | null
          created_at: string
          failure_code: string | null
          id: string
          lease_until: string | null
          next_attempt_at: string
          state: string
          target: string
          updated_at: string
          upload_id: string
        }
        Insert: {
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          created_at?: string
          failure_code?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at?: string
          state?: string
          target: string
          updated_at?: string
          upload_id: string
        }
        Update: {
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          created_at?: string
          failure_code?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at?: string
          state?: string
          target?: string
          updated_at?: string
          upload_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cleanup_tasks_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: false
            referencedRelation: "media_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      contribution_receipts: {
        Row: {
          body_hash: string
          contribution_id: string
          request_hash: string
        }
        Insert: {
          body_hash: string
          contribution_id: string
          request_hash: string
        }
        Update: {
          body_hash?: string
          contribution_id?: string
          request_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "contribution_receipts_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: true
            referencedRelation: "contributions"
            referencedColumns: ["id"]
          },
        ]
      }
      contribution_versions: {
        Row: {
          contribution_id: string
          created_at: string
          share_on_open: boolean
          text: string
          upload_id: string | null
          version: number
        }
        Insert: {
          contribution_id: string
          created_at?: string
          share_on_open: boolean
          text: string
          upload_id?: string | null
          version: number
        }
        Update: {
          contribution_id?: string
          created_at?: string
          share_on_open?: boolean
          text?: string
          upload_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "contribution_versions_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: false
            referencedRelation: "contributions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contribution_versions_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: false
            referencedRelation: "media_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      contributions: {
        Row: {
          capsule_id: string
          created_at: string
          current_version: number
          id: string
          kind: string
          owner_id: string
          slot: number
          status: string
          updated_at: string
          withdrawn_at: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          current_version?: number
          id?: string
          kind: string
          owner_id: string
          slot: number
          status?: string
          updated_at?: string
          withdrawn_at?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          current_version?: number
          id?: string
          kind?: string
          owner_id?: string
          slot?: number
          status?: string
          updated_at?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contributions_capsule_id_owner_id_fkey"
            columns: ["capsule_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
          {
            foreignKeyName: "contributions_current_fk"
            columns: ["id", "current_version"]
            isOneToOne: false
            referencedRelation: "contribution_versions"
            referencedColumns: ["contribution_id", "version"]
          },
        ]
      }
      invitations: {
        Row: {
          capsule_id: string
          created_at: string
          expires_at: string
          id: string
          request_hash: string | null
          revoked_at: string | null
          token_hash: string
          used_at: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          expires_at: string
          id?: string
          request_hash?: string | null
          revoked_at?: string | null
          token_hash: string
          used_at?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          request_hash?: string | null
          revoked_at?: string | null
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invitations_capsule_id_fkey"
            columns: ["capsule_id"]
            isOneToOne: false
            referencedRelation: "capsules"
            referencedColumns: ["id"]
          },
        ]
      }
      media_artifacts: {
        Row: {
          actual_bytes: number
          duration_seconds: number | null
          mime: string
          sha256_hex: string
          upload_id: string
          variant: string
        }
        Insert: {
          actual_bytes: number
          duration_seconds?: number | null
          mime: string
          sha256_hex: string
          upload_id: string
          variant: string
        }
        Update: {
          actual_bytes?: number
          duration_seconds?: number | null
          mime?: string
          sha256_hex?: string
          upload_id?: string
          variant?: string
        }
        Relationships: [
          {
            foreignKeyName: "media_artifacts_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: false
            referencedRelation: "processing_jobs"
            referencedColumns: ["upload_id"]
          },
        ]
      }
      media_transcriptions: {
        Row: {
          language: string | null
          status: string
          transcript: string | null
          upload_id: string
          words: Json | null
        }
        Insert: {
          language?: string | null
          status: string
          transcript?: string | null
          upload_id: string
          words?: Json | null
        }
        Update: {
          language?: string | null
          status?: string
          transcript?: string | null
          upload_id?: string
          words?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "media_transcriptions_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: true
            referencedRelation: "processing_jobs"
            referencedColumns: ["upload_id"]
          },
        ]
      }
      media_uploads: {
        Row: {
          capsule_id: string
          created_at: string
          declared_bytes: number
          declared_mime: string
          duration_seconds: number | null
          expires_at: string
          id: string
          kind: string
          object_id: string
          owner_id: string
          status: string
          validated_at: string | null
          validated_bytes: number | null
          validated_mime: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          declared_bytes: number
          declared_mime: string
          duration_seconds?: number | null
          expires_at: string
          id?: string
          kind: string
          object_id?: string
          owner_id: string
          status?: string
          validated_at?: string | null
          validated_bytes?: number | null
          validated_mime?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          declared_bytes?: number
          declared_mime?: string
          duration_seconds?: number | null
          expires_at?: string
          id?: string
          kind?: string
          object_id?: string
          owner_id?: string
          status?: string
          validated_at?: string | null
          validated_bytes?: number | null
          validated_mime?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "media_uploads_capsule_id_owner_id_fkey"
            columns: ["capsule_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
        ]
      }
      memberships: {
        Row: {
          capsule_id: string
          display_name: string
          has_submitted: boolean
          joined_at: string
          member_slot: number | null
          revoked_at: string | null
          role: string
          user_id: string
        }
        Insert: {
          capsule_id: string
          display_name: string
          has_submitted?: boolean
          joined_at?: string
          member_slot?: number | null
          revoked_at?: string | null
          role: string
          user_id: string
        }
        Update: {
          capsule_id?: string
          display_name?: string
          has_submitted?: boolean
          joined_at?: string
          member_slot?: number | null
          revoked_at?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_capsule_id_fkey"
            columns: ["capsule_id"]
            isOneToOne: false
            referencedRelation: "capsules"
            referencedColumns: ["id"]
          },
        ]
      }
      processing_jobs: {
        Row: {
          attempts: number
          claim_token: string | null
          completed_at: string | null
          created_at: string
          failure_code: string | null
          id: string
          lease_until: string | null
          next_attempt_at: string
          state: string
          updated_at: string
          upload_id: string
        }
        Insert: {
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          created_at?: string
          failure_code?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at?: string
          state?: string
          updated_at?: string
          upload_id: string
        }
        Update: {
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          created_at?: string
          failure_code?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at?: string
          state?: string
          updated_at?: string
          upload_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "processing_jobs_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: true
            referencedRelation: "upload_receipts"
            referencedColumns: ["upload_id"]
          },
        ]
      }
      upload_receipts: {
        Row: {
          body_hash: string
          request_hash: string
          upload_id: string
        }
        Insert: {
          body_hash: string
          request_hash: string
          upload_id: string
        }
        Update: {
          body_hash?: string
          request_hash?: string
          upload_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "upload_receipts_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: true
            referencedRelation: "media_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_capsule_invitation: {
        Args: {
          p_display_name: string
          p_token_hash: string
          p_user_id: string
        }
        Returns: string
      }
      author_media_job: {
        Args: { p_capsule_id: string; p_job_id: string; p_owner_id: string }
        Returns: Json
      }
      cancel_media_upload: {
        Args: { p_capsule_id: string; p_owner_id: string; p_upload_id: string }
        Returns: undefined
      }
      capsule_progress: {
        Args: { p_capsule_id: string; p_user_id: string }
        Returns: {
          caller_role: string
          id: string
          member_count: number
          prompt: string
          status: string
          submitted_count: number
          title: string
          version: number
        }[]
      }
      capsule_progress_v2: {
        Args: { p_capsule_id: string; p_user_id: string }
        Returns: {
          caller_role: string
          can_open: boolean
          id: string
          member_count: number
          prompt: string
          status: string
          submitted_count: number
          title: string
          version: number
        }[]
      }
      claim_media_cleanup: {
        Args: { p_lease_seconds: number; p_task_id?: string }
        Returns: {
          deadline: string
          storage_key: string
          task_id: string
          token: string
        }[]
      }
      claim_media_job: {
        Args: { p_job_id?: string; p_lease_seconds: number }
        Returns: {
          deadline: string
          declared_bytes: number
          job_id: string
          kind: string
          mime: string
          object_id: string
          token: string
          upload_id: string
        }[]
      }
      complete_media_upload: {
        Args: { p_capsule_id: string; p_owner_id: string; p_upload_id: string }
        Returns: string
      }
      confirm_media_job: {
        Args: {
          p_bytes: number
          p_duration?: number
          p_job_id: string
          p_language?: string
          p_mime: string
          p_sanitized_bytes?: number
          p_sanitized_mime?: string
          p_sanitized_sha256?: string
          p_sha256: string
          p_token: string
          p_transcript?: string
          p_transcription_status?: string
          p_words?: Json
        }
        Returns: string
      }
      create_capsule_invitation: {
        Args: {
          p_capsule_id: string
          p_request_hash: string
          p_token_hash: string
          p_user_id: string
        }
        Returns: {
          expires_at: string
          invite_id: string
        }[]
      }
      create_capsule_once: {
        Args: {
          p_display_name: string
          p_key: string
          p_organizer_id: string
          p_prompt: string
          p_title: string
        }
        Returns: string
      }
      create_capsule_with_organizer: {
        Args: {
          p_display_name: string
          p_organizer_id: string
          p_prompt: string
          p_title: string
        }
        Returns: string
      }
      create_contribution: {
        Args: {
          p_capsule_id: string
          p_kind: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
          p_upload_id?: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      create_contribution_once: {
        Args: {
          p_capsule_id: string
          p_key: string
          p_kind: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
          p_upload_id?: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      edit_contribution: {
        Args: {
          p_capsule_id: string
          p_expected_version: number
          p_id: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      edit_own_contribution: {
        Args: {
          p_capsule_id: string
          p_expected_version: number
          p_id: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      fail_media_job: {
        Args: { p_code: string; p_job_id: string; p_token: string }
        Returns: string
      }
      finish_media_cleanup: {
        Args: { p_success: boolean; p_task_id: string; p_token: string }
        Returns: string
      }
      list_my_capsules: { Args: never; Returns: Json }
      list_my_contributions: {
        Args: { p_capsule_id: string }
        Returns: {
          items: Json
        }[]
      }
      lock_contribution_capsule: {
        Args: { p_capsule_id: string; p_owner_id: string }
        Returns: string
      }
      lock_invitation_capsule: {
        Args: { p_capsule_id: string; p_user_id: string }
        Returns: string
      }
      media_cleanup_allowed: {
        Args: { p_target: string; p_upload_id: string }
        Returns: boolean
      }
      media_job_blocker: { Args: { p_upload_id: string }; Returns: string }
      media_storage_key: {
        Args: { p_target: string; p_upload_id: string }
        Returns: string
      }
      reconcile_media_cleanup: {
        Args: { p_completed_at: string; p_task_id: string }
        Returns: boolean
      }
      reserve_media_upload: {
        Args: {
          p_bytes: number
          p_capsule_id: string
          p_expires_at: string
          p_key: string
          p_kind: string
          p_mime: string
          p_owner_id: string
        }
        Returns: {
          expires_at: string
          upload_id: string
        }[]
      }
      revoke_capsule_invitation: {
        Args: { p_capsule_id: string; p_invite_id: string; p_user_id: string }
        Returns: undefined
      }
      schedule_media_cleanup: {
        Args: { p_upload_id: string }
        Returns: undefined
      }
      withdraw_contribution: {
        Args: { p_capsule_id: string; p_id: string; p_owner_id: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalAmplify">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
