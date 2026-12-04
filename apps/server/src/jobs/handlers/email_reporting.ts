// apps/server/src/jobs/handlers/email_reporting.ts

import { emailSenderService } from '../../modules/dev-tools/email-sender/service';
import argosPool from '../../config/database';
import { isJobEnabled } from '../utils/jobUtils';
import { logJobExecution } from '../utils/jobLogger';
import { decodeRollback } from '../../utils/rollBackDaysConvertor';

export const emailReportHandler = async (req: any, res: any) => {
  const executionStartTime = new Date().toISOString();
  console.log(`\n${'='.repeat(80)}`);
  console.log(`[${executionStartTime}] 🚀 EMAIL REPORTING JOB STARTED`);
  console.log(`${'='.repeat(80)}\n`);

  try {
    // Check if job is enabled
    const status = await isJobEnabled(8);
    console.log(`📋 Job Status Check: ${status ? '✅ ENABLED' : '❌ DISABLED'}`);
    
    if (!status) {
      console.log(`⚠️ Email reporting job is disabled. Exiting.`);
      return res.status(503).json({ 
        message: 'Email reporting job is disabled',
        timestamp: executionStartTime
      });
    }

    // Log job execution
    await logJobExecution('email_reporting');
    console.log(`✅ Job execution logged successfully`);

    // Get rollback days configuration
    const jobScheduleQuery = `select roll_back_days from jobs where id = 8`;
    const [jobSchedule]: any = await argosPool.query(jobScheduleQuery);
    
    const { roll_back_days } = jobSchedule[0] || {};
    const { startDate, endDate } = decodeRollback(roll_back_days);
    
    console.log(`📅 Date Range: ${startDate} to ${endDate}`);
    console.log(`📊 Comparison: Year over Year`);

    // Fetch email schedules
    const query = `
      select e.report_type, e.reporting_email, e.website_id, e.days, e.time, e.product_category, c.client_id 
      from email_schedule e 
      inner join websites c on e.website_id = c.id 
      where e.days is not null 
      and e.reporting_email is not null 
      and (e.report_type = 'SEM' or e.report_type = 'BOTH')
    `;
    
    console.log(`\n🔍 Querying email schedules...`);
    const [emailScheduled]: any = await argosPool.query(query);
    console.log(`📦 Found ${emailScheduled?.length || 0} total SEM schedules in database`);

    if (!emailScheduled || emailScheduled.length === 0) {
      console.log(`⚠️ No SEM email schedules found in database`);
      return res.status(404).json({ 
        error: 'No SEM email schedules found',
        timestamp: executionStartTime
      });
    }

    // Get current time in Pacific Time
    const now = new Date();
    const pacificTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    
    const jsDay = pacificTime.getDay();
    const todayNum = jsDay === 0 ? 7 : jsDay;
    
    const currentHour = String(pacificTime.getHours()).padStart(2, '0');
    const currentMinute = String(pacificTime.getMinutes()).padStart(2, '0');
    const currentTime = `${currentHour}:${currentMinute}`;
    
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const todayName = dayNames[jsDay];
    
    console.log(`\n⏰ Current Execution Time:`);
    console.log(`   UTC: ${now.toISOString()}`);
    console.log(`   Pacific Time: ${pacificTime.toISOString()}`);
    console.log(`   Day: ${todayName} (${todayNum})`);
    console.log(`   Time: ${currentTime} (PT)`);
    console.log(`   Timezone: America/Los_Angeles\n`);

    // Process each schedule
    console.log(`${'─'.repeat(80)}`);
    console.log(`Processing ${emailScheduled.length} schedules...`);
    console.log(`${'─'.repeat(80)}\n`);

   
const todayObjects = await Promise.all(
  emailScheduled.map(async (record: any, index: number) => {
    console.log(`\n[Schedule ${index + 1}/${emailScheduled.length}] Website ID: ${record.website_id}`);
    console.log(`   Report Type: ${record.report_type}`);
    console.log(`   Scheduled Days: ${record.days}`);
    console.log(`   Scheduled Time: ${record.time}`);
    console.log(`   Product Category: ${record.product_category || 'Not set'}`);
    
    // LOG: Raw reporting_email field
    console.log(`   ⚠️ RAW reporting_email field type:`, typeof record.reporting_email);
    console.log(`   ⚠️ RAW reporting_email field value:`, JSON.stringify(record.reporting_email));
    
    const daysArr = String(record.days)
      .split(',')
      .map((d: string) => d.trim());

    console.log(`   Days Array: [${daysArr.join(', ')}]`);
    console.log(`   Today Number: ${todayNum}`);
    console.log(`   Day Match: ${daysArr.includes('0') || daysArr.includes(String(todayNum)) ? '✅ YES' : '❌ NO'}`);

    // Check if today matches the schedule
    if (daysArr.includes('0') || daysArr.includes(String(todayNum))) {
      const scheduledTime = record.time || '00:00';
      
      console.log(`   Time Check: Current(${currentTime}) vs Scheduled(${scheduledTime})`);
      console.log(`   Time Match: ${currentTime === scheduledTime ? '✅ YES' : '❌ NO'}`);
      
      if (currentTime !== scheduledTime) {
        console.log(`   ⏭️  Skipping: Time mismatch\n`);
        return null;
      }

      console.log(`   🎯 MATCH! Processing this schedule...`);

      const categoryType = record.product_category || 'Product Type L1';
      
      // LOG: Parse reporting_email if it's a string
      let reportingEmailObj = record.reporting_email;
      console.log(`   🔍 Before parsing - Type:`, typeof reportingEmailObj);
      
      if (typeof reportingEmailObj === 'string') {
        console.log(`   ⚠️ reporting_email is a STRING, parsing JSON...`);
        try {
          reportingEmailObj = JSON.parse(reportingEmailObj);
          console.log(`   ✅ Parsed JSON successfully:`, JSON.stringify(reportingEmailObj));
        } catch (parseError) {
          console.error(`   ❌ Failed to parse reporting_email JSON:`, parseError);
          console.log(`   ⏭️  Skipping: Cannot parse reporting_email\n`);
          return null;
        }
      } else {
        console.log(`   ℹ️ reporting_email is already an object (auto-parsed by MySQL driver)`);
      }
      
      const semEmails = reportingEmailObj?.sem || [];
      
      console.log(`   📧 Extracted SEM Emails (type: ${typeof semEmails}, isArray: ${Array.isArray(semEmails)}):`, JSON.stringify(semEmails));
      console.log(`   📧 Number of recipients: ${semEmails.length}`);
      
      if (!Array.isArray(semEmails) || semEmails.length === 0) {
        console.log(`   ⚠️  No SEM emails configured, skipping...\n`);
        return null;
      }

      const currentRecord = {
        clientid: record.client_id,
        websiteid: record.website_id,
        reportType: 'SEM',
        days: daysArr,
        time: scheduledTime,
        categoryType: categoryType,
        semEmails: semEmails,
      };

      let sentSEM = false;
      const emailResults: any[] = [];
      
      try {
        console.log(`   📊 Generating SEM report...`);
        
        const reportResult = await emailSenderService.generateReportData({
          clientId: currentRecord.clientid,
          websiteId: currentRecord.websiteid,
          startDate,
          endDate,
          comparison: 'year',
          reportType: 'SEM',
          categoryType: categoryType,
        });

        const reportSEM = Array.isArray(reportResult) ? reportResult[0] : reportResult;
        
        if (reportSEM) {
          console.log(`   ✅ Report generated successfully`);
          console.log(`   📧 Sending to ${currentRecord.semEmails.length} recipient(s)...`);
          
          // LOG: Detailed sending for each recipient
          for (let i = 0; i < currentRecord.semEmails.length; i++) {
            const emailAddr = currentRecord.semEmails[i];
            const recipientNum = i + 1;
            
            console.log(`\n   📨 [Recipient ${recipientNum}/${currentRecord.semEmails.length}] Sending to: ${emailAddr}`);
            console.log(`      ⏰ Send attempt started at: ${new Date().toISOString()}`);
            
          
            // 1. Declare sendStartTime here, using 'let' so it's visible to catch.
            let sendStartTime = 0;
          

            try {
              // 2. Assign the value inside the try block.
              sendStartTime = Date.now();
              
              const result = await emailSenderService.sendReportEmail({
                to: emailAddr,
                reportData: reportSEM,
              });
              
              const sendDuration = Date.now() - sendStartTime;
              
              console.log(`      ✅ Send completed in ${sendDuration}ms`);
              console.log(`      📋 Result:`, JSON.stringify(result));
              
              emailResults.push({
                recipient: emailAddr,
                success: true,
                duration: sendDuration,
                result: result
              });
              
              // Add delay between sends to respect rate limits (2 seconds)
              if (i < currentRecord.semEmails.length - 1) {
                console.log(`      ⏳ Waiting 2 seconds before next send...`);
                await new Promise(resolve => setTimeout(resolve, 2000));
              }
              
            } catch (sendError) {
              // 3. Now 'sendStartTime' is accessible in the catch block.
              const sendDuration = Date.now() - sendStartTime;
              console.error(`      ❌ Failed to send to ${emailAddr} after ${sendDuration}ms`);
              console.error(`      ❌ Error:`, sendError);
              console.error(`      ❌ Error message:`, sendError instanceof Error ? sendError.message : String(sendError));
              console.error(`      ❌ Error stack:`, sendError instanceof Error ? sendError.stack : 'No stack trace');
              
              emailResults.push({
                recipient: emailAddr,
                success: false,
                duration: sendDuration,
                error: sendError instanceof Error ? sendError.message : String(sendError)
              });
            }
          }
          
          sentSEM = emailResults.some(r => r.success);
          
          console.log(`\n   📊 Email Send Summary:`);
          console.log(`      Total recipients: ${emailResults.length}`);
          console.log(`      Successful: ${emailResults.filter(r => r.success).length}`);
          console.log(`      Failed: ${emailResults.filter(r => !r.success).length}`);
          console.log(`      Details:`, JSON.stringify(emailResults, null, 2));
          
        } else {
          console.log(`   ⚠️  Report generation returned null\n`);
        }
      } catch (err) {
        console.error(`   ❌ Error in report generation/sending:`, err);
        console.error(`   Error details:`, {
          clientId: currentRecord.clientid,
          websiteId: currentRecord.websiteid,
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined
        });
      }
      
      return { ...currentRecord, sentSEM, emailResults };
    }
    
    console.log(`   ⏭️  Skipping: Day doesn't match\n`);
    return null;
  }),
);




    const filteredTodayObjects = todayObjects.filter(Boolean);

    console.log(`\n${'='.repeat(80)}`);
    console.log(`📊 EXECUTION SUMMARY`);
    console.log(`${'='.repeat(80)}`);
    console.log(`Total schedules in DB: ${emailScheduled.length}`);
    console.log(`Matched schedules: ${filteredTodayObjects.length}`);
    console.log(`Reports sent: ${filteredTodayObjects.filter(r => r.sentSEM).length}`);
    console.log(`Execution completed at: ${new Date().toISOString()}`);
    console.log(`${'='.repeat(80)}\n`);

    res.send({
      success: true,
      message: 'SEM email reports processed successfully',
      timestamp: executionStartTime,
      completedAt: new Date().toISOString(),
      today: todayNum,
      todayName: todayName,
      currentTime: currentTime,
      dateRange: {
        startDate,
        endDate,
        comparison: 'year'
      },
      processedSchedules: emailScheduled.length,
      matchedSchedules: filteredTodayObjects.length,
      sentReports: filteredTodayObjects,
    });
    
  } catch (error) {
    console.error(`\n${'='.repeat(80)}`);
    console.error(`❌ FATAL ERROR IN EMAIL REPORTING JOB`);
    console.error(`${'='.repeat(80)}`);
    console.error(error);
    console.error(`${'='.repeat(80)}\n`);
    
    res.status(500).json({
      success: false,
      error: 'Email reporting job failed',
      message: error instanceof Error ? error.message : String(error),
      timestamp: executionStartTime
    });
  }
};